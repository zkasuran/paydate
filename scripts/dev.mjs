// Local server: serves web/ and mounts api/**/*.js with the same (req, res) shape Vercel gives. Sends the production headers.
import http from 'node:http';
import { readFile, readdir, access } from 'node:fs/promises';
import { dirname, extname, join, normalize, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(fileURLToPath(new URL('..', import.meta.url)));
const web = join(root, 'web');
const port = Number(process.env.PORT || 8793);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.yaml': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const conf = JSON.parse(await readFile(join(root, 'vercel.json'), 'utf8'));
const globalHeaders = conf.headers.find((x) => x.source === '/(.*)').headers;

/** The function file for an /api path, as Vercel picks it: an exact file first, then a [param].js in the same folder. */
async function apiFile(name, query) {
  // Vercel never routes to files that start with an underscore (api/_guard.js is a helper, not a function).
  if (name.split('/').some((part) => part.startsWith('_'))) throw Object.assign(new Error('not a function'), { code: 'ENOENT' });
  const exact = join(root, 'api', `${name}.js`);
  try { await access(exact); return exact; } catch { /* try a dynamic segment */ }
  const dir = dirname(exact);
  const dyn = (await readdir(dir).catch(() => [])).find((f) => /^\[[a-z0-9_]+\]\.js$/i.test(f));
  if (!dyn) throw Object.assign(new Error('no such function'), { code: 'ENOENT' });
  query[dyn.slice(1, -4)] = basename(name);
  return join(dir, dyn);
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  for (const { key, value } of globalHeaders) res.setHeader(key, value);
  try {
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5).replace(/[^a-z0-9_/-]/gi, '');
      req.query = Object.fromEntries(url.searchParams);
      // Vercel parses a JSON body into req.body. Do the same, with a size cap.
      if (req.method === 'POST') {
        const chunks = [];
        let size = 0;
        for await (const c of req) { size += c.length; if (size > 256_000) { res.statusCode = 413; return res.end('Too large'); } chunks.push(c); }
        const text = Buffer.concat(chunks).toString('utf8');
        try { req.body = /json/.test(req.headers['content-type'] || '') && text ? JSON.parse(text) : text; } catch { req.body = text; }
      }
      const mod = await import(pathToFileURL(await apiFile(name, req.query)).href);
      res.status = (c) => { res.statusCode = c; return res; };
      res.json = (o) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
      return await mod.default(req, res);
    }
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (p.endsWith('/')) p += 'index.html';
    if (!extname(p)) p += '.html';
    const body = await readFile(join(web, p));
    res.setHeader('content-type', types[extname(p)] || 'application/octet-stream');
    res.end(body);
  } catch (e) {
    res.statusCode = e.code === 'ENOENT' || e.code === 'ERR_MODULE_NOT_FOUND' ? 404 : 500;
    res.end(res.statusCode === 404 ? 'Not found' : 'Server error');
  }
}).listen(port, '127.0.0.1', () => console.log(`paydate dev on http://127.0.0.1:${port}`));
