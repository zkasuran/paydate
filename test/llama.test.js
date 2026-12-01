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
let hits = 0;
const server = http.createServer((req, res) => {
  hits += 1;
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(body); };
  if (req.url === '/v2/chains') return send(200, JSON.stringify(chains));
  if (req.url === '/lite/protocols2') return send(200, JSON.stringify(list));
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
