// Ship gate for the static site and API. Fails the build on anything a strict CSP or a reviewer would catch.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const web = new URL('../web/', import.meta.url).pathname;
const problems = [];
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const files = walk(web);

for (const f of files.filter((x) => x.endsWith('.html'))) {
  const t = readFileSync(f, 'utf8');
  const name = f.slice(web.length);
  if (/\sstyle=/.test(t)) problems.push(`${name}: inline style attribute (blocked by CSP)`);
  if (/<script(?![^>]*\ssrc=)/.test(t)) problems.push(`${name}: inline script (blocked by CSP)`);
  if (!/<script src="\/js\/theme\.js"><\/script>/.test(t)) problems.push(`${name}: missing the no-flash theme script`);
  if (!/<meta name="viewport"/.test(t) || !/<title>/.test(t) || !/<meta name="description"/.test(t)) problems.push(`${name}: missing viewport, title or description`);
  if (!/id="shell-top"/.test(t) || !/id="shell-foot"/.test(t)) problems.push(`${name}: not on the shared shell`);
}
for (const f of files.filter((x) => x.endsWith('.js'))) {
  const t = readFileSync(f, 'utf8');
  const name = f.slice(web.length);
  // The browser loads these unbundled, so a syntax error only shows up as a blank page. Catch it here.
  try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); } catch (e) { problems.push(`${name}: syntax error: ${String(e.stderr).split('\n').find((l) => /Error/.test(l)) || 'node --check failed'}`); }
  if (/\.innerHTML\s*=|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(t)) problems.push(`${name}: unsafe HTML or eval`);
  if (/setAttribute\(\s*['"]style['"]/.test(t)) problems.push(`${name}: sets an inline style attribute`);
  if (/https?:\/\/(?!www\.w3\.org)/.test(t.replace(/\/\/.*$/gm, ''))) problems.push(`${name}: calls an outside host from the browser (connect-src is self only)`);
}
const text = files.filter((x) => /\.(html|js|css)$/.test(x)).map((f) => readFileSync(f, 'utf8')).join('\n');
if (/[\u2013\u2014]/.test(text)) problems.push('an em or en dash is in the site copy');
const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const csp = vercel.headers[0].headers.find((h) => h.key === 'Content-Security-Policy')?.value || '';
if (!/default-src 'none'/.test(csp) || /unsafe-inline|unsafe-eval/.test(csp)) problems.push('CSP is missing or too loose');

console.log(problems.length ? `site check failed:\n- ${problems.join('\n- ')}` : `site check ok: ${files.length} files, strict CSP, no inline code`);
process.exit(problems.length ? 1 : 0);
