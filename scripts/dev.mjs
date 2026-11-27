// Local server: serves web/ and mounts api/**/*.js with the same (req, res) shape Vercel gives. Sends the production headers.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(fileURLToPath(new URL('..', import.meta.url)));
const web = join(root, 'web');
const port = Number(process.env.PORT || 8793);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.yaml': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const conf = JSON.parse(await readFile(join(root, 'vercel.json'), 'utf8'));
const globalHeaders = conf.headers.find((x) => x.source === '/(.*)').headers;

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  for (const { key, value } of globalHeaders) res.setHeader(key, value);
  try {
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5).replace(/[^a-z0-9_/-]/gi, '');
      const mod = await import(pathToFileURL(join(root, 'api', `${name}.js`)).href);
      req.query = Object.fromEntries(url.searchParams);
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
