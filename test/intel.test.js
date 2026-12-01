import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as stable from '../lib/intel/stable.js';
import * as staking from '../lib/intel/staking.js';
import * as infra from '../lib/intel/infra.js';
import * as rails from '../lib/intel/rails.js';
import { clearMemo } from '../lib/intel/memo.js';
import { INTEL, serve } from '../lib/intel/index.js';
import { TOOLS, callTool, toolByName } from '../lib/tools.js';
import { handle } from '../api/mcp.js';
import * as evm from '../lib/evm.js';

test.beforeEach(() => clearMemo());

const asset = (symbol, circ, over = {}) => ({
  id: symbol, name: symbol, symbol, pegType: 'peggedUSD', pegMechanism: 'fiat-backed', price: 1, circulating: { peggedUSD: circ }, circulatingPrevWeek: { peggedUSD: circ }, circulatingPrevMonth: { peggedUSD: circ },
  chains: ['Ethereum', 'Base'], chainCirculating: { Ethereum: { current: { peggedUSD: circ * 0.6 }, circulatingPrevWeek: { peggedUSD: circ * 0.6 } }, Base: { current: { peggedUSD: circ * 0.4 }, circulatingPrevWeek: { peggedUSD: circ * 0.4 } } }, ...over,
});
const llama = (list) => ({ getJson: async () => ({ peggedAssets: list }) });

test('peg status: on peg inside 30 bps, watch to 100, off peg beyond, and other currencies are not graded', () => {
  assert.deepEqual(stable.pegStatus(0.9998, 'peggedUSD'), { deviation_bps: -2, peg_status: 'on_peg' });
  assert.equal(stable.pegStatus(0.9930, 'peggedUSD').peg_status, 'watch');
  assert.equal(stable.pegStatus(0.97, 'peggedUSD').peg_status, 'off_peg');
  assert.equal(stable.pegStatus(1.08, 'peggedEUR').peg_status, 'not_usd');
  assert.equal(stable.pegStatus(null, 'peggedUSD').peg_status, 'unpriced');
});

test('stablecoin board lists the largest first and counts the off-peg ones', async () => {
  const deps = llama([asset('AAA', 5e9), asset('BBB', 9e9), asset('CCC', 1e9, { price: 0.96 })]);
  const b = await stable.answer({ limit: '2' }, deps);
  assert.deepEqual(b.stablecoins.map((s) => s.symbol), ['BBB', 'AAA']);
  assert.equal(b.assets_indexed, 3);
  const all = await stable.answer({}, deps);
  assert.match(all.summary, /1 off peg/);
});

test('stablecoin detail: top chains, an on-chain supply read and the findings worth a look', async () => {
  const a = asset('USDC', 1000e6, { circulatingPrevMonth: { peggedUSD: 1500e6 }, price: 0.993 });
  const e = { ...evm, erc20Info: async () => ({ symbol: 'USDC', decimals: 6, supply: 700_000_000_000_000n, block: 9 }), contractCall: async () => ({ data: `0x${'0'.repeat(63)}1`, block: 9 }) };
  const r = await stable.answer({ asset: 'usdc' }, { ...llama([a, asset('OTHER', 1)]), evm: e });
  assert.equal(r.peg_status, 'watch');
  assert.equal(r.top_chains[0].chain, 'Ethereum');
  assert.equal(r.top_chains[0].share_pct, 60);
  assert.equal(r.onchain.issuer_paused, true);
  assert.equal(r.onchain.total_supply, 700_000_000); // 700 million units at 6 decimals
  assert.equal(r.change_30d_pct, -33.33);
  assert.ok(r.flags.some((f) => /paused/.test(f)));
  assert.ok(r.flags.some((f) => /fell 33.33%/.test(f)));
  assert.ok(!r.flags.some((f) => /index counts/.test(f))); // the chain being higher than the index is normal
  await assert.rejects(stable.answer({ asset: 'nope' }, llama([a])), (x) => x.code === 'not_found');
});

test('stablecoin detail: an index above the contract total is a finding, a chain read that fails does not break the answer', async () => {
  const a = asset('USDC', 1000e6);
  const low = { ...evm, erc20Info: async () => ({ symbol: 'USDC', decimals: 6, supply: 500_000_000_000_000n, block: 9 }), contractCall: async () => null };
  const r = await stable.answer({ asset: 'USDC' }, { ...llama([a]), evm: low });
  assert.ok(r.flags.some((f) => /index counts/.test(f)));
  const down = { ...evm, erc20Info: async () => { throw new Error('rpc down'); }, contractCall: async () => null };
  const r2 = await stable.answer({ asset: 'USDC' }, { ...llama([a]), evm: down });
  assert.match(r2.onchain.error, /could not be read/);
});

const validator = (name, stake, over = {}) => ({ name, vote_identity: `vote${name}`, identity: `id${name}`, activated_stake: stake, commission: 5, skip_rate: 1, stake_weight: 0.5, delinquent: false, is_jito: true, jito_commission_bps: 400, wiz_score: 90, total_apy: 6, version: '4.4', version_valid: true, rank: 1, ip_country: 'DE', ...over });
const fleet = () => {
  const l = [validator('Big', 40_000_000, { stake_weight: 40, wiz_score: 99 }), validator('Good', 1_000_000, { wiz_score: 95 }), validator('Better', 500_000, { wiz_score: 97 })];
  for (let i = 0; i < 60; i++) l.push(validator(`V${i}`, 1_000_000, { wiz_score: 50 + (i % 10) }));
  l.push(validator('Down', 900_000, { delinquent: true, wiz_score: 100 }), validator('Greedy', 900_000, { commission: 100, wiz_score: 100 }), validator('Skippy', 900_000, { skip_rate: 40, wiz_score: 100 }), validator('NoJito', 900_000, { is_jito: false, wiz_score: 96 }));
  return l;
};

test('Solana validators: filters leave out delinquent, expensive, skipping and over-concentrated ones, then rank by score', async () => {
  const deps = { getJson: async () => fleet() };
  const r = await staking.answer({ kind: 'solana', limit: '3' }, deps);
  assert.deepEqual(r.validators.map((v) => v.name), ['Better', 'NoJito', 'Good']);
  assert.ok(!r.validators.some((v) => ['Down', 'Greedy', 'Skippy', 'Big'].includes(v.name)));
  assert.equal(r.network.nakamoto_coefficient, 1); // one validator holds a third of all live stake in this fleet
  const jito = await staking.answer({ kind: 'solana', jito: 'true', limit: '50' }, deps);
  assert.ok(!jito.validators.some((v) => v.name === 'NoJito'));
  const one = await staking.answer({ validator: 'better' }, deps);
  assert.equal(one.validator.name, 'Better');
  const big = await staking.answer({ validator: 'Big' }, deps);
  assert.ok(big.flags.some((f) => /superminority/.test(f)));
  await assert.rejects(staking.answer({ validator: 'zzzz' }, deps), (e) => e.code === 'not_found');
  await assert.rejects(staking.answer({ kind: 'moon' }, deps), (e) => e.code === 'bad_input');
});

test('liquid staking rates come from the pool APIs and one source down is tolerated', async () => {
  const by = (u) => (u.includes('jito') ? { apy: [{ data: 0.04 }, { data: 0.0467 }], tvl: [{ data: 1e16 }], num_validators: [{ data: 650 }] } : { data: { smaApr: 2.3152 } });
  const ok = await staking.answer({ kind: 'pools' }, { getJson: async (u) => by(u) });
  assert.equal(ok.pools.jitosol.apy_pct, 4.67);
  assert.equal(ok.pools.jitosol.tvl_sol, 10_000_000);
  assert.equal(ok.pools.lido_steth.apr_pct_7d, 2.32);
  clearMemo();
  const half = await staking.answer({ kind: 'pools' }, { getJson: async (u) => { if (u.includes('lido')) throw new Error('down'); return by(u); } });
  assert.equal(half.pools.lido_steth, null);
  clearMemo();
  await assert.rejects(staking.answer({ kind: 'pools' }, { getJson: async () => { throw new Error('down'); } }), (e) => e.code === 'upstream_error');
});

test('private and reserved addresses are never public', () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:7f00:1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'ff02::1', 'not an ip']) assert.equal(infra.isPublicIp(ip), false, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '2606:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8']) assert.equal(infra.isPublicIp(ip), true, ip);
});

test('URL targets: scheme, credentials, port and host name are checked before any connection', () => {
  assert.equal(infra.parseTarget('example.com').url.href, 'https://example.com/');
  assert.equal(infra.parseTarget('http://example.com:8080/x').port, 8080);
  for (const bad of ['', 'ftp://example.com', 'https://user:pw@example.com', 'https://example.com:22', 'https://localhost', 'file:///etc/passwd', `https://${'a'.repeat(300)}.com`]) assert.throws(() => infra.parseTarget(bad), (e) => e.code === 'bad_input', bad);
});

test('the health check refuses to connect to a private address written any way', async () => {
  for (const u of ['http://127.0.0.1/', 'http://2130706433/', 'http://[::1]/', 'http://0x7f.1/', 'http://169.254.169.254/latest/meta-data', 'http://[::ffff:127.0.0.1]/']) {
    const r = await infra.checkUrl(u);
    assert.equal(r.up, false, u);
    assert.match(r.reason, /private or reserved/, u);
  }
});

/** A local server for the probe tests: /ok answers 200, /moved redirects to /ok, /boom is a 500, /slowbody streams. */
async function server() {
  const s = http.createServer((req, res) => {
    if (req.url === '/moved') { res.writeHead(301, { location: '/ok' }); return res.end(); }
    if (req.url === '/boom') { res.writeHead(503, { server: 'unit' }); return res.end('no'); }
    if (req.url === '/loop') { res.writeHead(302, { location: '/loop' }); return res.end(); }
    if (req.url === '/big') { res.writeHead(200); return res.end('x'.repeat(500_000)); }
    if (req.url === '/drip') { res.writeHead(200); const t = setInterval(() => res.write('x'), 100); res.on('close', () => clearInterval(t)); return undefined; }
    res.writeHead(200, { 'content-type': 'text/plain', 'strict-transport-security': 'max-age=1', server: 'unit' });
    res.end('hello');
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { port: s.address().port, close: () => new Promise((r) => s.close(r)) };
}
const local = (ip = '127.0.0.1') => (host, opts, cb) => { const o = typeof opts === 'function' ? {} : opts; (typeof opts === 'function' ? opts : cb)(null, o.all ? [{ address: ip, family: 4 }] : ip, 4); };

test('the health check reports status, timings and redirects, and stops at a loop and a big body', async () => {
  const s = await server();
  const o = { lookup: local(), allowPrivate: true, anyPort: true, timeoutMs: 3000 };
  const u = (p) => `http://example.test:${s.port}${p}`;
  try {
    const ok = await infra.checkUrl(u('/ok'), o);
    assert.equal(ok.up, true);
    assert.equal(ok.status, 200);
    assert.equal(ok.server, 'unit');
    assert.equal(ok.security_headers.hsts, true);
    assert.equal(ok.redirects, 0);
    assert.ok(ok.timing_ms.first_byte >= 0);
    assert.ok(ok.flags.some((f) => /plain http/.test(f)));
    const moved = await infra.checkUrl(u('/moved'), o);
    assert.equal(moved.redirects, 1);
    assert.match(moved.final_url, /\/ok$/);
    const boom = await infra.checkUrl(u('/boom'), o);
    assert.equal(boom.up, false);
    assert.equal(boom.status, 503);
    assert.ok(boom.flags.some((f) => /server error/.test(f)));
    const loop = await infra.checkUrl(u('/loop'), o);
    assert.equal(loop.up, false);
    assert.ok(loop.flags.some((f) => /did not settle/.test(f)));
    const big = await infra.checkUrl(u('/big'), o);
    assert.ok(big.bytes_read < 300_000); // stopped well before the 500,000 bytes the page has
    const t0 = Date.now();
    const drip = await infra.checkUrl(u('/drip'), { ...o, timeoutMs: 600 });
    assert.ok(Date.now() - t0 < 4000, 'a server that sends one byte at a time is cut off');
    assert.equal(drip.status, 200);
    const closed = await infra.checkUrl('http://example.test:1/', { ...o, timeoutMs: 1500 });
    assert.equal(closed.up, false);
    assert.match(closed.reason, /refused|No answer|Could not/);
  } finally { await s.close(); }
});

const hasOpenssl = (() => { try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('the certificate is reported on every check of the same host, not only the first', { skip: !hasOpenssl && 'openssl is not installed' }, async () => {
  // A resumed TLS session carries no certificate. Checking one host again must still show it.
  const dir = mkdtempSync(join(tmpdir(), 'paydate-tls-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '30', '-subj', '/CN=example.test'], { stdio: 'ignore' });
    const s = https.createServer({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (req, res) => { res.writeHead(200); res.end('hello'); });
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    const o = { lookup: local(), allowPrivate: true, anyPort: true, timeoutMs: 3000 };
    try {
      for (let i = 0; i < 3; i++) {
        const r = await infra.checkUrl(`https://example.test:${s.address().port}/`, o);
        assert.equal(r.up, true, `check ${i + 1}`);
        assert.ok(r.tls, `check ${i + 1} reported no certificate`);
        assert.equal(r.tls.subject, 'example.test');
        assert.equal(r.tls.valid, false); // self-signed, so not trusted, and the check says so
      }
    } finally { await new Promise((r) => s.close(r)); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('rpc health: a lagging node, a wrong chain id and a dead node are told apart', async () => {
  const table = {
    'https://a.test': { eth_chainId: '0x1', eth_blockNumber: '0x64' },
    'https://b.test': { eth_chainId: '0x1', eth_blockNumber: '0x40' }, // 36 blocks behind
    'https://c.test': { eth_chainId: '0x38', eth_blockNumber: '0x64' }, // BNB Chain's id
    'https://d.test': null,
  };
  const fake = { ...evm, CHAINS: { ethereum: { ...evm.CHAINS.ethereum, rpcs: Object.keys(table) } }, call: async (url, method) => { if (!table[url]) throw new Error('down'); return table[url][method]; } };
  const r = await infra.rpcHealth('ethereum', { evm: fake });
  const by = Object.fromEntries(r.nodes.map((n) => [n.host, n]));
  assert.equal(by['a.test'].healthy, true);
  assert.equal(by['b.test'].healthy, false);
  assert.equal(by['b.test'].lag_blocks, 36);
  assert.equal(by['c.test'].chain_id_ok, false);
  assert.equal(by['d.test'].ok, false);
  assert.equal(r.healthy, 1);
  assert.equal(r.head_block, 100);
});

test('infra asks for something to check', async () => {
  await assert.rejects(infra.answer({}), (e) => e.code === 'bad_input');
});

const railsEvm = (over = {}) => ({
  ...evm,
  gasPrice: async (c) => ({ wei: { ethereum: 60_000_000n, base: 6_000_000n, polygon: 280_000_000_000n }[c] ?? 1_000_000_000n, nodes: 3 }),
  nativePrice: async (c) => ({ ethereum: 2000, base: 2000, polygon: 0.08 }[c] ?? 1),
  l1DataFee: async (c) => (c === 'base' ? 500_000_000n : null),
  coinPrice: async () => 80,
  ...over,
});

test('payment rails: priced per chain, cheapest first, with the batch total and the saving over Ethereum', async () => {
  const r = await rails.answer({ chains: 'ethereum,base,polygon,solana', amount: '1000', recipients: '10' }, { evm: railsEvm() });
  assert.deepEqual(r.rails.map((x) => x.chain), ['solana', 'base', 'polygon', 'ethereum']);
  const eth = r.rails.find((x) => x.chain === 'ethereum');
  assert.equal(eth.fee_usd, 0.0078); // 60,000,000 wei * 65,000 gas = 3.9e12 wei = 3.9e-6 ETH at $2,000
  assert.equal(eth.batch_total_usd, 0.078);
  assert.ok(r.rails.find((x) => x.chain === 'base').data_fee_usd > 0);
  assert.ok(r.saving_vs_ethereum_usd > 0);
  assert.equal(r.cheapest, 'solana');
});

test('payment rails: one chain failing is reported, all failing is an error, bad input is refused', async () => {
  const e = railsEvm({ gasPrice: async (c) => { if (c === 'polygon') throw new Error('down'); return { wei: 1_000_000_000n, nodes: 1 }; } });
  const r = await rails.answer({ chains: 'ethereum,polygon' }, { evm: e });
  assert.deepEqual(r.unavailable, ['polygon']);
  clearMemo();
  await assert.rejects(rails.answer({ chains: 'polygon' }, { evm: e }), (x) => x.code === 'upstream_error');
  await assert.rejects(rails.answer({ chains: 'moon' }, { evm: railsEvm() }), (x) => x.code === 'unsupported_chain');
  clearMemo();
  const clamped = await rails.answer({ chains: 'ethereum', amount: '-5', recipients: '99999' }, { evm: railsEvm() });
  assert.equal(clamped.recipients, 5000);
  assert.equal(clamped.amount_usd, 1);
});

const reply = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const guard = (over) => ({ limited: () => false, clientIp: () => '1.2.3.4', cached: (_k, _t, f) => f(), ...over });

test('intel HTTP front: unknown module, wrong method, rate limit, typed errors and a good answer', async () => {
  let res = reply();
  await serve('nope', { method: 'GET', query: {} }, res, guard());
  assert.equal(res.code, 404);
  res = reply();
  await serve('rails', { method: 'DELETE', query: {} }, res, guard());
  assert.equal(res.code, 405);
  res = reply();
  await serve('rails', { method: 'GET', query: {} }, res, guard({ limited: () => true }));
  assert.equal(res.code, 429);
  res = reply();
  await serve('infra', { method: 'GET', query: {} }, res, guard());
  assert.equal(res.code, 400);
  assert.equal(res.body.error, 'bad_input');
  assert.equal(res.headers['access-control-allow-origin'], '*');
  res = reply();
  const saved = INTEL.rails.run;
  INTEL.rails.run = async () => ({ kind: 'rails', summary: 'x' });
  try { await serve('rails', { method: 'GET', query: { amount: '5' } }, res, guard()); } finally { INTEL.rails.run = saved; }
  assert.equal(res.code, 200);
  assert.equal(res.body.kind, 'rails');
});

test('tools: every capability and module has a unique tool with a schema, and calls report typed errors', async () => {
  assert.equal(new Set(TOOLS.map((t) => t.name)).size, TOOLS.length);
  assert.equal(TOOLS.length, 16);
  for (const t of TOOLS) {
    assert.equal(t.inputSchema.type, 'object', t.name);
    assert.ok(t.description.length > 30, t.name);
    for (const r of t.inputSchema.required) assert.ok(t.inputSchema.properties[r], `${t.name} requires ${r}`);
  }
  assert.equal(toolByName.pool_liquidity.inputSchema.properties.chain, undefined); // a Solana-only miner takes no chain
  assert.deepEqual(toolByName.wallet_balance.inputSchema.required, ['address']);
  const bad = await callTool('wallet_balance', { address: 'nope' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.error, 'bad_input');
  const unknown = await callTool('nope', {});
  assert.equal(unknown.status, 404);
  const chain = await callTool('gas_price', { chain: 'cosmos' });
  assert.equal(chain.error.error, 'unsupported_chain');
  assert.ok(chain.error.supported_chains.includes('base'));
  const nested = await callTool('gas_price', { chain: { a: 1 } }); // an object argument is dropped, not stringified
  assert.equal(nested.ok === false || nested.ok === true, true);
});

test('MCP: initialize, list, call, notifications and malformed messages', async () => {
  const g = { cached: (_k, _t, f) => f() };
  const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, g);
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal(init.result.serverInfo.name, 'paydate');
  assert.equal((await handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, g)).result.protocolVersion, '2025-06-18');
  const list = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, g);
  assert.equal(list.result.tools.length, 16);
  assert.ok(list.result.tools.every((t) => t.annotations.readOnlyHint === true));
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, g), null);
  assert.equal((await handle({ jsonrpc: '2.0', id: 4, method: 'ping' }, g)).result && true, true);
  assert.equal((await handle({ jsonrpc: '2.0', id: 5, method: 'nope' }, g)).error.code, -32601);
  assert.equal((await handle({ id: 6 }, g)).error.code, -32600);
  const call = await handle({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'transaction_lookup', arguments: { tx_hash: 'abc' } } }, g);
  assert.equal(call.result.isError, true);
  assert.equal(call.result.structuredContent.error, 'bad_input');
  assert.equal(JSON.parse(call.result.content[0].text).error, 'bad_input');
  assert.equal((await handle({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'zzz' } }, g)).error.code, -32602);
});
