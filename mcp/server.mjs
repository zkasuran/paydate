#!/usr/bin/env node
// Paydate MCP server for a local agent (stdio). Every read tool is forwarded to the hosted Paydate MCP server. Two tools exist only
// here because they need a key that must stay on your machine: quote_intelligence (free, reads the price) and buy_intelligence
// (spends Telegraph test USDC from your own escrow). Buying is off until you set PAYDATE_ALLOW_BUY=1 and EVM_PRIVATE_KEY.
//   PAYDATE_URL        hosted server, default https://paydate.vercel.app
//   PAYDATE_ALLOW_BUY  1 to enable buy_intelligence
//   EVM_PRIVATE_KEY    your buyer key (never sent anywhere except to sign locally)
//   PAYDATE_RECEIPTS   receipts file, default ./paydate-receipts.jsonl
import { createInterface } from 'node:readline';
import { makeKit, ALLOWED_INTENTS } from '../lib/buyer-kit.js';

const BASE = (process.env.PAYDATE_URL || 'https://paydate.vercel.app').replace(/\/$/, '');
const BUY = process.env.PAYDATE_ALLOW_BUY === '1';
const kit = BUY ? makeKit({ receiptsPath: process.env.PAYDATE_RECEIPTS || './paydate-receipts.jsonl' }) : null;

const intentProp = { type: 'string', enum: [...ALLOWED_INTENTS], description: 'Telegraph intent to ask' };
const LOCAL = [
  { name: 'quote_intelligence', title: 'Price of a Telegraph answer', description: 'What the Telegraph network asks for one answer to an intent, without paying. Nothing is signed.', inputSchema: { type: 'object', properties: { intent: intentProp, params: { type: 'object', description: 'The intent\'s request parameters, for example {"chain":"base"}', additionalProperties: { type: 'string' } } }, required: ['intent', 'params'], additionalProperties: false }, annotations: { readOnlyHint: true } },
  ...(BUY ? [{ name: 'buy_intelligence', title: 'Buy a Telegraph answer', description: 'Buy one answer from the Telegraph network with the local buyer key. Refuses above the per-call limit or past the run budget, checks the price you confirmed and appends a receipt. Spends Telegraph test USDC.', inputSchema: { type: 'object', properties: { intent: intentProp, params: { type: 'object', additionalProperties: { type: 'string' } }, confirm_price_usd: { type: 'number', description: 'The price you saw from quote_intelligence. The purchase is refused if it changed.' } }, required: ['intent', 'params', 'confirm_price_usd'], additionalProperties: false }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true } }] : []),
];

async function hosted(body) {
  const res = await fetch(`${BASE}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  if (res.status === 202) return null;
  return res.json();
}
const text = (id, obj, isError = false) => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(obj) }], structuredContent: obj, isError } });

async function handle(msg) {
  const { id, method, params } = msg;
  if (method === 'tools/list') {
    const up = await hosted(msg).catch(() => null);
    return { jsonrpc: '2.0', id, result: { tools: [...(up?.result?.tools || []), ...LOCAL] } };
  }
  if (method === 'tools/call' && params?.name === 'quote_intelligence') {
    try { return text(id, await (kit || makeKit()).quote(params.arguments.intent, params.arguments.params)); }
    catch (e) { return text(id, { error: e.code || 'error', message: e.message }, true); }
  }
  if (method === 'tools/call' && params?.name === 'buy_intelligence') {
    if (!kit) return text(id, { error: 'buying_disabled', message: 'Set PAYDATE_ALLOW_BUY=1 and EVM_PRIVATE_KEY to enable buying.' }, true);
    try { const a = params.arguments; return text(id, await kit.buy(a.intent, a.params, { confirmPrice: a.confirm_price_usd })); }
    catch (e) { return text(id, { error: e.code || 'error', message: e.message }, true); }
  }
  if (method === 'initialize') { const up = await hosted(msg).catch(() => null); if (up?.result) { up.result.serverInfo = { ...up.result.serverInfo, name: 'paydate-local' }; return up; } }
  return hosted(msg).catch(() => (id === undefined ? null : { jsonrpc: '2.0', id, error: { code: -32603, message: 'The hosted Paydate server did not answer.' } }));
}

const rl = createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`); return; }
  const out = await handle(msg).catch(() => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32603, message: 'Internal error' } }));
  if (out && msg.id !== undefined) process.stdout.write(`${JSON.stringify(out)}\n`);
});
