// Drive headless Chrome over the DevTools protocol: open a URL, run steps, save screenshots.
// Usage: node scripts/drive.mjs <out-dir> <script.json>   (steps: goto, wait, click, type, shot, eval, theme, size)
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

const [outDir, scriptPath] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const steps = JSON.parse(readFileSync(scriptPath, 'utf8'));
const port = 9300 + Math.floor(Math.random() * 400);
const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`, '--user-data-dir=/tmp/exl-chrome-' + port, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pending = new Map(); const logs = [];
async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) { ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; }); return; }
    } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error('chrome did not start');
}
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value; };
try {
  await connect();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); }
    else if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) logs.push(`${d.params.type}: ${d.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    else if (d.method === 'Runtime.exceptionThrown') logs.push('exception: ' + d.params.exceptionDetails.text + ' ' + (d.params.exceptionDetails.exception?.description || ''));
    else if (d.method === 'Log.entryAdded' && d.params.entry.level !== 'info') logs.push(`${d.params.entry.level}: ${d.params.entry.text} ${d.params.entry.url || ''}`);
  };
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'hover', value: 'hover' }, { name: 'pointer', value: 'fine' }] }).catch(() => {}); await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const s of steps) {
    if (s.goto) { await send('Page.navigate', { url: s.goto }); await sleep(s.settle ?? 1200); }
    else if (s.wait) await evalJs(`new Promise((ok, no) => { const t0 = Date.now(); const f = () => document.querySelector(${JSON.stringify(s.wait)}) ? ok(true) : Date.now() - t0 > ${s.timeout ?? 45000} ? no(new Error('timeout waiting for ' + ${JSON.stringify(s.wait)})) : setTimeout(f, 200); f(); })`);
    else if (s.click) { await evalJs(`(() => { const e = document.querySelector(${JSON.stringify(s.click)}); if (!e) throw new Error('no element ' + ${JSON.stringify(s.click)}); e.click(); return true; })()`); await sleep(s.settle ?? 400); }
    else if (s.type) { await evalJs(`(() => { const e = document.querySelector(${JSON.stringify(s.type[0])}); e.value = ${JSON.stringify(s.type[1])}; e.dispatchEvent(new Event('input', {bubbles:true})); return true; })()`); }
    else if (s.submit) { await evalJs(`document.querySelector(${JSON.stringify(s.submit)}).requestSubmit()`); await sleep(s.settle ?? 600); }
    else if (s.theme) { await evalJs(`localStorage.setItem('exitline:theme', ${JSON.stringify(s.theme)}); document.documentElement.setAttribute('data-theme', ${JSON.stringify(s.theme)}); true`); await sleep(200); }
    else if (s.size) { await send('Emulation.setDeviceMetricsOverride', { width: s.size[0], height: s.size[1], deviceScaleFactor: 1, mobile: s.size[0] < 600 }); await sleep(300); }
    else if (s.hover) { await evalJs(`document.querySelector(${JSON.stringify(s.hover)}).dispatchEvent(new MouseEvent('mouseenter', {bubbles:true}))`); await sleep(300); }
    else if (s.mouse) {
      // real pointer path: move to the centre of s.mouse[0], then glide to the centre of s.mouse[1], optionally click
      const center = async (sel) => evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no element ' + ${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      const [x0, y0] = await center(s.mouse[0]);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 }); await sleep(250);
      let [x1, y1] = [x0, y0];
      for (const target of s.mouse.slice(1)) {
        [x1, y1] = await center(target);
        const [xa, ya] = [x0, y0];
        for (let i = 1; i <= 12; i++) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xa + (x1 - xa) * i / 12, y: ya + (y1 - ya) * i / 12 }); await sleep(30); }
      }
      if (s.press) { await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', clickCount: 1 }); await sleep(s.settle ?? 800); }
    }
    else if (s.eval) { const v = await evalJs(s.eval); console.log('eval:', JSON.stringify(v)); }
    else if (s.shot) {
      const full = s.full ? await evalJs('Math.min(document.documentElement.scrollHeight, 3000)') : null;
      if (full) await send('Emulation.setDeviceMetricsOverride', { width: s.width ?? 1280, height: full, deviceScaleFactor: 1, mobile: false });
      const r = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(`${outDir}/${s.shot}.png`, Buffer.from(r.data, 'base64'));
      if (full) await send('Emulation.setDeviceMetricsOverride', { width: s.width ?? 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      console.log('shot:', s.shot);
    }
  }
  console.log(logs.length ? 'console problems:\n' + [...new Set(logs)].join('\n') : 'console: clean');
} catch (e) { console.log('DRIVE FAIL:', e.message); console.log([...new Set(logs)].join('\n')); process.exitCode = 1; }
finally { try { ws?.close(); } catch {} chrome.kill('SIGKILL'); }
