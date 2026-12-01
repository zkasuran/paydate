// Endpoint and node health: is a URL up, how fast, when does its certificate expire, and which public RPC nodes are healthy right now.
// The URL check connects to addresses it has just verified are public. It refuses private, loopback, link-local and reserved
// ranges at connection time (so a DNS answer that changes between the check and the connect cannot reach them), allows only
// ports 80, 443, 8080 and 8443, follows at most four redirects and reads at most 64 KB.
import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import * as evm from '../evm.js';
import * as sol from '../solana.js';
import { getJson } from '../http.js';
import { fail } from '../miners/common.js';

// A resumed TLS session sends no certificate, so a second check of the same host would report no certificate at all. Never resume.
const tlsAgent = new https.Agent({ maxCachedSessions: 0 });
import { memo } from './memo.js';

const PORTS = new Set([80, 443, 8080, 8443]);
const MAX_BYTES = 64 * 1024;
const MAX_REDIRECTS = 4;

/** The eight 16-bit groups of an IPv6 address, or null when it does not parse. */
function v6groups(ip) {
  let s = ip.toLowerCase().split('%')[0];
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (v4) s = `${s.slice(0, v4.index)}${((+v4[1] << 8) | +v4[2]).toString(16)}:${((+v4[3] << 8) | +v4[4]).toString(16)}`;
  const [head, tail, extra] = s.split('::');
  if (extra !== undefined) return null;
  const h = head ? head.split(':') : [];
  const t = tail !== undefined && tail ? tail.split(':') : [];
  const fill = tail === undefined ? 0 : 8 - h.length - t.length;
  if (tail === undefined ? h.length !== 8 : fill < 0) return null;
  const parts = [...h, ...Array(fill).fill('0'), ...t].map((x) => parseInt(x || '0', 16));
  return parts.length === 8 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? parts : null;
}

/** True only for an address on the public internet. IPv4 and IPv6, including IPv4-mapped. */
export function isPublicIp(ip) {
  const kind = net.isIP(ip);
  if (kind === 4) {
    const [a, b, c] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0 && c === 0) return false;
    if (a === 192 && b === 0 && c === 2) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  if (kind === 6) {
    const g = v6groups(ip);
    if (!g) return false;
    const [a, b, c, d, e, f, x, y] = g;
    if (g.every((n) => n === 0) || (g.slice(0, 7).every((n) => n === 0) && y === 1)) return false; // :: and ::1
    if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && (f === 0xffff || f === 0)) return isPublicIp(`${x >> 8}.${x & 255}.${y >> 8}.${y & 255}`); // IPv4-mapped and IPv4-compatible
    if (a === 0x64 && b === 0xff9b) return false; // NAT64
    if ((a & 0xfe00) === 0xfc00 || (a & 0xffc0) === 0xfe80 || (a & 0xff00) === 0xff00) return false; // unique local, link local, multicast
    if (a === 0x2001 && (b === 0xdb8 || b === 0)) return false; // documentation, Teredo
    if (a === 0x2002) return false; // 6to4 embeds an IPv4 address
    return true;
  }
  return false;
}

/** The URL to check, or a typed failure. Credentials in the URL, odd ports and non-web schemes are refused. */
export function parseTarget(input, { anyPort = false } = {}) {
  let raw = String(input ?? '').trim();
  if (!raw) throw fail('bad_input', 'Send a URL or a host name, for example https://example.com.');
  if (raw.length > 300) throw fail('bad_input', 'That URL is too long.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let u;
  try { u = new URL(raw); } catch { throw fail('bad_input', 'That is not a valid URL.'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw fail('bad_input', 'Only http and https URLs can be checked.');
  if (u.username || u.password) throw fail('bad_input', 'Leave the user name and password out of the URL.');
  const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
  if (!anyPort && !PORTS.has(port)) throw fail('bad_input', 'Only ports 80, 443, 8080 and 8443 can be checked.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host.includes('.') && !net.isIP(host) && !host.includes(':')) throw fail('bad_input', 'Send a full host name such as example.com.');
  return { url: u, host, port };
}

/** A dns lookup that only ever hands the socket a public address. */
export const publicLookup = (hostname, opts, cb) => {
  const cb2 = typeof opts === 'function' ? opts : cb;
  const o = typeof opts === 'function' ? {} : opts || {};
  dns.lookup(hostname, { all: true, family: o.family || 0 }, (err, addrs) => {
    if (err) return cb2(err);
    const bad = addrs.find((a) => !isPublicIp(a.address));
    if (bad || !addrs.length) return cb2(Object.assign(new Error('That host resolves to a private or reserved address.'), { code: 'EPRIVATE' }));
    return o.all ? cb2(null, addrs) : cb2(null, addrs[0].address, addrs[0].family);
  });
};

/** One request with timings. Resolves with what was seen. Never follows a redirect on its own. */
function once(u, { timeoutMs, lookup, method, allowPrivate }) {
  const opts = { allowPrivate };
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const t0 = process.hrtime.bigint();
    const ms = () => Number((process.hrtime.bigint() - t0) / 1_000_000n);
    const t = {};
    let finish = null;
    const hn = u.hostname.replace(/^\[|\]$/g, '');
    // A node does not call lookup for an address written as a number, so check those here. The URL parser has already turned 2130706433 or 0x7f.1 into 127.0.0.1.
    if (net.isIP(hn) && !isPublicIp(hn) && !opts.allowPrivate) return reject(Object.assign(new Error('private address'), { code: 'EPRIVATE' }));
    const req = lib.request({
      protocol: u.protocol, hostname: hn, port: u.port || undefined, path: `${u.pathname}${u.search}`, method, lookup, servername: net.isIP(hn) ? undefined : hn, agent: u.protocol === 'https:' ? tlsAgent : undefined,
      rejectUnauthorized: false, // a monitor reports a bad certificate instead of failing on it. Nothing secret is sent.
      headers: { 'user-agent': 'paydate-health/1.0 (+https://paydate.vercel.app/infra)', accept: '*/*', 'accept-encoding': 'identity' },
    }, (res) => {
      t.ttfb = ms();
      let bytes = 0;
      res.on('data', (d) => { bytes += d.length; if (bytes >= MAX_BYTES) res.destroy(); });
      const done = () => resolve({ status: res.statusCode, headers: res.headers, bytes, timing: { ...t, total: ms() }, tls: t.tls || null, remote: t.remote || null });
      // Once the headers are in, a cut-off body is still an answer: the page responded.
      finish = done;
      res.on('end', done); res.on('close', done); res.on('error', done);
    });
    req.on('socket', (s) => {
      s.once('lookup', (_e, address) => { t.dns = ms(); t.remote = address; });
      s.once('connect', () => { t.connect = ms(); });
      s.once('secureConnect', () => {
        t.tlsMs = ms();
        const c = s.getPeerCertificate();
        if (c && c.valid_to) {
          const to = new Date(c.valid_to).getTime();
          t.tls = {
            valid: !!s.authorized, error: s.authorized ? null : String(s.authorizationError || 'unverified'), protocol: s.getProtocol?.() || null,
            subject: c.subject?.CN || null, issuer: c.issuer?.O || c.issuer?.CN || null, valid_from: new Date(c.valid_from).toISOString(), valid_to: new Date(to).toISOString(), days_left: Math.floor((to - Date.now()) / 86_400_000),
            names: String(c.subjectaltname || '').split(',').map((x) => x.trim().replace(/^DNS:/, '')).filter(Boolean).slice(0, 12),
          };
        }
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })));
    // The socket timeout above only fires on silence. A server that sends one byte at a time must still be cut off.
    const hard = setTimeout(() => req.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })), timeoutMs + 1500);
    req.on('close', () => clearTimeout(hard));
    req.on('error', (e) => (finish ? finish() : reject(e)));
    req.end();
  });
}

const explain = (e) => {
  const c = e?.code;
  if (c === 'EPRIVATE') return 'The host resolves to a private or reserved address, which is not checked.';
  if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return 'The name does not resolve.';
  if (c === 'ECONNREFUSED') return 'The connection was refused.';
  if (c === 'ETIMEDOUT') return 'No answer in time.';
  if (c === 'ECONNRESET') return 'The connection was reset.';
  return `Could not connect (${String(c || e?.message || 'error').slice(0, 40)}).`;
};

/** Check one URL. opts.lookup and opts.timeoutMs exist for tests. */
export async function checkUrl(input, opts = {}) {
  const { url } = parseTarget(input, { anyPort: opts.anyPort });
  const lookup = opts.lookup || publicLookup;
  const timeoutMs = opts.timeoutMs || 8000;
  const hops = [];
  let u = url;
  let first = null;
  let settled = false;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    let r;
    try { r = await once(u, { timeoutMs, lookup, method: 'GET', allowPrivate: opts.allowPrivate }); }
    catch (e) {
      if (i === 0) return { kind: 'url', url: url.href, up: false, status: null, reason: explain(e), as_of: new Date().toISOString(), source: 'Paydate health probe', summary: `${url.hostname} is down or unreachable: ${explain(e)}` };
      hops.push({ url: u.href, status: null, error: explain(e) });
      break;
    }
    first = first || r;
    hops.push({ url: u.href, status: r.status, ms: r.timing.total });
    const loc = r.headers.location;
    if (r.status >= 300 && r.status < 400 && loc) {
      try { u = new URL(loc, u); } catch { break; }
      if (!['http:', 'https:'].includes(u.protocol) || (!opts.anyPort && !PORTS.has(Number(u.port || (u.protocol === 'https:' ? 443 : 80))))) break;
      continue;
    }
    first = { ...r, final: u.href };
    settled = true;
    break;
  }
  const r = first;
  const up = settled && r.status != null && r.status < 500;
  const tls = r.tls || null;
  const slow = r.timing.ttfb > 2000;
  const flags = [];
  if (!settled) flags.push('The redirects did not settle on a page.');
  else if (r.status >= 500) flags.push(`Answers with a server error (${r.status}).`);
  else if (r.status >= 400) flags.push(`Answers ${r.status}: the page itself is not found or not allowed.`);
  if (tls && !tls.valid) flags.push(`The certificate is not trusted (${tls.error}).`);
  if (tls && tls.days_left <= 14) flags.push(tls.days_left < 0 ? 'The certificate has expired.' : `The certificate expires in ${tls.days_left} days.`);
  if (slow) flags.push(`First byte took ${r.timing.ttfb} ms.`);
  if (url.protocol === 'http:' && !hops.some((h) => /^https:/.test(h.url))) flags.push('Served over plain http with no redirect to https.');
  return {
    kind: 'url', url: url.href, final_url: r.final || u.href, up, status: r.status, redirects: Math.max(0, hops.length - 1), hops: hops.slice(0, 6),
    timing_ms: { dns: r.timing.dns ?? null, connect: r.timing.connect != null && r.timing.dns != null ? r.timing.connect - r.timing.dns : null, tls: r.timing.tlsMs != null && r.timing.connect != null ? r.timing.tlsMs - r.timing.connect : null, first_byte: r.timing.ttfb, total: r.timing.total },
    server: r.headers.server || null, content_type: r.headers['content-type'] || null, bytes_read: r.bytes, address: r.remote, tls, security_headers: {
      hsts: !!r.headers['strict-transport-security'], csp: !!r.headers['content-security-policy'], x_content_type_options: !!r.headers['x-content-type-options'], frame_protection: !!(r.headers['x-frame-options'] || /frame-ancestors/i.test(r.headers['content-security-policy'] || '')),
    },
    flags, as_of: new Date().toISOString(), source: 'Paydate health probe (one GET from the Paydate server)',
    summary: `${url.hostname} is ${up ? 'up' : 'down'} (${r.status}), first byte in ${r.timing.ttfb} ms${tls ? `, certificate valid for ${tls.days_left} more days` : ''}.`,
  };
}

// ---- RPC health ----
const LIMITED = /limit|rate|too many|usage|exceeded|allowance|capacity|429/i;
const timed = async (fn) => { const t = Date.now(); try { return { ok: true, value: await fn(), ms: Date.now() - t }; } catch (e) { return { ok: false, error: String(e?.message || e).slice(0, 80), ms: Date.now() - t }; } };

/** The public JSON-RPC nodes Paydate reads, one chain: reachable, right chain id, block height, lag behind the best node and speed. */
export async function rpcHealth(chain, deps = {}) {
  const e = deps.evm || evm;
  const c = e.CHAINS[chain];
  const rows = await Promise.all(c.rpcs.map(async (url) => {
    const [id, bn] = await Promise.all([timed(() => e.call(url, 'eth_chainId')), timed(() => e.call(url, 'eth_blockNumber'))]);
    const block = bn.ok ? parseInt(bn.value, 16) : null;
    const error = id.ok && bn.ok ? null : id.error || bn.error;
    return { host: new URL(url).host, url, ok: id.ok && bn.ok, chain_id_ok: id.ok ? parseInt(id.value, 16) === c.id : null, block, latency_ms: Math.max(id.ms, bn.ms), error, limited: !!error && LIMITED.test(error) };
  }));
  const best = Math.max(0, ...rows.map((r) => r.block ?? 0));
  const out = rows.map((r) => ({ ...r, lag_blocks: r.block == null ? null : best - r.block, healthy: r.ok && r.chain_id_ok !== false && best - r.block <= 5 }));
  return { kind: 'rpc', chain, chain_id: c.id, nodes: out, healthy: out.filter((r) => r.healthy).length, total: out.length, head_block: best || null, as_of: new Date().toISOString(), source: 'Paydate health probe', summary: `${out.filter((r) => r.healthy).length} of ${out.length} public ${c.name} nodes are healthy at block ${best || 'n/a'}.` };
}

export async function solanaHealth(deps = {}) {
  const urls = (deps.endpoints || sol.endpoints)();
  const rows = await Promise.all(urls.map(async (url) => {
    const [slot, health] = await Promise.all([timed(() => getJson(url, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'getSlot', params: [{ commitment: 'confirmed' }] }, timeoutMs: 8000, retries: 0 })), timed(() => getJson(url, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'getHealth' }, timeoutMs: 8000, retries: 0 }))]);
    const s = slot.ok ? slot.value.result ?? null : null;
    return { host: new URL(url).host, ok: slot.ok && s != null, slot: s, health: health.ok ? (health.value.result ?? health.value.error?.message ?? null) : null, latency_ms: Math.max(slot.ms, health.ms), error: slot.ok ? null : slot.error };
  }));
  const best = Math.max(0, ...rows.map((r) => r.slot ?? 0));
  const out = rows.map((r) => ({ ...r, lag_slots: r.slot == null ? null : best - r.slot, healthy: r.ok && best - r.slot <= 50 }));
  return { kind: 'rpc', chain: 'solana', nodes: out, healthy: out.filter((r) => r.healthy).length, total: out.length, head_block: best || null, as_of: new Date().toISOString(), source: 'Paydate health probe', summary: `${out.filter((r) => r.healthy).length} of ${out.length} Solana RPC nodes are healthy at slot ${best || 'n/a'}.` };
}

export async function answer(q, deps = {}) {
  const url = String(q.url ?? q.host ?? '').trim();
  const rpc = String(q.rpc ?? q.chain ?? '').trim().toLowerCase();
  if (url) return checkUrl(url, deps);
  if (rpc) {
    if (rpc === 'solana') return memo('infra:rpc:solana', 10_000, () => solanaHealth(deps));
    const chain = (deps.evm || evm).resolveChain(rpc);
    return memo(`infra:rpc:${chain}`, 10_000, () => rpcHealth(chain, deps));
  }
  throw fail('bad_input', 'Send url=https://example.com to check a site. Send rpc=ethereum (base, arbitrum, optimism, polygon, avalanche, bsc or solana also work) to check public RPC nodes.');
}
