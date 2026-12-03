import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// The DefiLlama client reads its address from LLAMA_BASE, so a local server stands in for it.
const chains = [
  { name: 'Ethereum', gecko_id: 'ethereum', tvl: 37e9 }, { name: 'OP Mainnet', gecko_id: 'optimism', tvl: 4e8 }, { name: 'Optimism', gecko_id: 'optimism', tvl: 0 },
  { name: 'BSC', gecko_id: 'binancecoin', tvl: 4.2e9 }, { name: 'Binance', gecko_id: 'binancecoin', tvl: 0 }, { name: 'Base', gecko_id: null, tvl: 4.7e9 }, { name: 'Solana', gecko_id: 'solana', tvl: 4.7e9 },
];
const list = {
  protocols: [{ name: 'Curve DEX', tvl: 999e6 }, { name: 'Curve LlamaLend', tvl: 87e6 }, { name: 'Aave V3', tvl: 15e9 }, { name: 'Aave V2', tvl: 1e9 }, { name: 'Kamino Lend', tvl: 1e9 }],
  parentProtocols: [{ id: 'parent#curve-finance', name: 'Curve Finance' }, { id: 'parent#aave', name: 'Aave' }],
};
const full = [
  { name: 'Aave V3', slug: 'aave-v3', tvl: 15e9, category: 'Lending', chainTvls: { Ethereum: 9e9, Base: 6e9, 'Base-borrowed': 2e9, borrowed: 3e9, staking: 1e6 }, change_1d: -1, change_7d: 4, parentProtocol: 'parent#aave', chains: ['Ethereum', 'Base'] },
  { name: 'Aave V2', slug: 'aave-v2', tvl: 1e9, category: 'Lending', chainTvls: { Ethereum: 1e9 }, change_1d: 0, change_7d: 0, parentProtocol: 'parent#aave', chains: ['Ethereum'] },
  { name: 'Curve DEX', slug: 'curve-dex', tvl: 999e6, category: 'Dexs', chainTvls: { Ethereum: 999e6 }, change_1d: 0, change_7d: 0, parentProtocol: 'parent#curve-finance', chains: ['Ethereum'] },
  { name: 'ether.fi Stake', slug: 'ether.fi-stake', tvl: 3e9, category: 'Liquid Staking', chainTvls: { Ethereum: 3e9 }, change_1d: 0, change_7d: 0, parentProtocol: 'parent#ether-fi', chains: ['Ethereum'] },
  { name: 'Fluid Lending', slug: 'fluid-lending', tvl: 6e8, category: 'Lending', chainTvls: { Ethereum: 6e8 }, change_1d: 0, change_7d: 0, parentProtocol: 'parent#fluid', chains: ['Ethereum'] },
  { name: 'Defi Saver Asset Management', slug: 'defi-saver-asset-management', tvl: 2e8, category: 'CDP Manager', chainTvls: { Ethereum: 2e8 }, change_1d: 0, change_7d: 0, chains: ['Ethereum'] },
  { name: 'Kamino Lend', slug: 'kamino-lend', tvl: 1e9, category: 'Lending', chainTvls: { Solana: 1e9 }, change_1d: 0, change_7d: 0, chains: ['Solana'] },
  { name: 'Kamino Liquidity', slug: 'kamino-liquidity', tvl: 3e8, category: 'Yield', chainTvls: { Solana: 3e8 }, change_1d: 0, change_7d: 0, chains: ['Solana'] },
];
const fullLite = { protocols: [], parentProtocols: [{ id: 'parent#aave', name: 'Aave' }, { id: 'parent#curve-finance', name: 'Curve Finance' }, { id: 'parent#ether-fi', name: 'ether.fi' }, { id: 'parent#fluid', name: 'Fluid', description: 'Money markets by Instadapp' }] };
let failFull = false;
let hits = 0;
const server = http.createServer((req, res) => {
  hits += 1;
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(body); };
  if (req.url === '/v2/chains') return send(200, JSON.stringify(chains));
  if (req.url === '/lite/protocols2') return send(200, JSON.stringify(failFull ? list : { ...list, parentProtocols: [...list.parentProtocols, ...fullLite.parentProtocols] }));
  if (req.url === '/protocols') return failFull ? send(500, 'down') : send(200, JSON.stringify(full));
  if (req.url === '/v2/historicalChainTvl') return send(200, JSON.stringify([{ date: 1796000000, tvl: 100e9 }, { date: 1796086400, tvl: 101e9 }]));
  if (req.url === '/tvl/aave') return send(200, '16000000000');
  if (req.url === '/tvl/ethereum') return send(200, ''); // the real API answers a chain name with an empty body
  if (req.url === '/tvl/curve-finance') return send(200, '1072000000');
  return send(400, 'Protocol not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
process.env.LLAMA_BASE = `http://127.0.0.1:${server.address().port}`;
const llama = await import('../lib/llama.js');
test.after(() => new Promise((r) => server.close(r)));

test('a chain is found by the name people use and the entry that holds the value is chosen', async () => {
  assert.equal((await llama.chainTvl('Ethereum')).tvlUsd, 37e9);
  assert.equal((await llama.chainTvl('Optimism')).name, 'OP Mainnet', 'Optimism is listed twice and only OP Mainnet holds the value');
  assert.equal((await llama.chainTvl('BNB Chain')).name, 'BSC');
  assert.equal((await llama.chainTvl('base')).name, 'Base');
  assert.equal(await llama.chainTvl('kamino'), null);
  assert.equal(await llama.chainTvl(''), null);
});

test('the chain list is fetched once and reused', async () => {
  llama._reset();
  hits = 0;
  await llama.chainTvl('Ethereum');
  await llama.chainTvl('Base');
  await llama.chainTvl('Solana');
  assert.equal(hits, 1);
});

test('a protocol name is turned into the slug DefiLlama prices, parents and whole-word prefixes first', async () => {
  assert.deepEqual(await llama.findProtocol('Aave'), ['aave', 'aave-v3', 'aave-v2']);
  assert.deepEqual((await llama.findProtocol('Curve')).slice(0, 2), ['curve-finance', 'curve-dex']);
  assert.deepEqual(await llama.findProtocol('kamino'), ['kamino-lend']);
  assert.deepEqual(await llama.findProtocol('Cur'), [], 'half a word is not a match');
  assert.deepEqual(await llama.findProtocol('x'), []);
});

test('a slug DefiLlama does not know and an empty body both mean no figure', async () => {
  assert.equal(await llama.protocolTvl('aave'), 16e9);
  assert.equal(await llama.protocolTvl('curve'), null);
  assert.equal(await llama.protocolTvl('ethereum'), null);
});

test('the directory sums a family over its listed versions and leaves borrowed and staking entries out of the chains', async () => {
  llama._reset();
  const dir = await llama.directory();
  const aave = dir.parents.find((p) => p.slug === 'aave');
  assert.equal(aave.tvl, 16e9);
  assert.equal(aave.category, 'Lending');
  assert.deepEqual(llama.chainBreakdown(aave).map((c) => c.chain), ['Ethereum', 'Base']);
  assert.equal(aave.chains.Base, 6e9);
  assert.ok(aave.change1d < 0 && aave.change1d > -1, 'the family change is weighted by value, not averaged');
});

test('a name finds its protocol: exact, whole words, spelling, renamed and the old name from a description; nothing by chance', async () => {
  llama._reset();
  const dir = await llama.directory();
  const top = (n) => llama.match(dir, n)[0];
  assert.equal(top('aave').entry.kind, 'parent', 'a family beats one of its versions');
  assert.equal(top('Aave V3').entry.slug, 'aave-v3');
  assert.equal(top('aave v3').how, 'exact');
  assert.equal(top('Defi Saver Asset Management').how, 'exact', 'the word Defi stays part of the name');
  assert.equal(top('etherfi').entry.name, 'ether.fi', 'spacing and dots do not matter');
  assert.equal(top('Curve').entry.name, 'Curve Finance');
  assert.equal(top('Curve').how, 'whole-words');
  assert.equal(top('Kamino').entry.name, 'Kamino Lend', 'the biggest of two whole-word matches first');
  assert.equal(top('Instadapp').entry.name, 'Fluid');
  assert.equal(top('Instadapp').how, 'alias');
  assert.equal(top('Kamino Lending').entry.name, 'Kamino Lend', 'a close spelling is accepted when nothing else is near');
  assert.equal(top('Kamino Lending').how, 'spelling');
  assert.deepEqual(llama.match(dir, 'Cur'), [], 'half a word is not a match');
  assert.deepEqual(llama.match(dir, 'Zzyzx Nonexistent'), []);
  assert.deepEqual(llama.match(dir, 'x'), []);
  assert.ok(llama.dice('kaminolend', 'kaminolending') > 0.8 && llama.dice('aave', 'curve') < 0.3);
});

test('categories and all of DeFi come from the same lists', async () => {
  llama._reset();
  const c = await llama.categoryTvl('lending');
  assert.equal(c.name, 'Lending');
  assert.equal(c.tvlUsd, 15e9 + 1e9 + 6e8 + 1e9);
  assert.equal(c.protocols, 4);
  assert.equal((await llama.categoryTvl('dexes')).name, 'Dexs');
  assert.equal(await llama.categoryTvl('nonsense'), null);
  const t = await llama.totalTvl();
  assert.equal(t.tvlUsd, 101e9);
  assert.ok(Math.abs(t.change1d - 1) < 1e-9);
});

test('when DefiLlama stops answering the last good directory is still served for a while, and nothing is invented without one', async () => {
  llama._reset();
  await llama.directory();
  const real = Date.now;
  Date.now = () => real() + 40 * 60_000; // past the 30 minute freshness, inside the six hour grace
  failFull = true;
  try {
    const stale = await llama.directory();
    assert.ok(stale.items.length > 0);
    llama._reset();
    await assert.rejects(llama.directory(), /./);
  } finally { failFull = false; Date.now = real; llama._reset(); }
});
