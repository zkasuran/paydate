// One real paid purchase with a saved receipt.
//   node --env-file=.env.buyer scripts/buy-once.mjs <pool address> [chain]
// The key is read from the environment. It is never printed or written.
import { mkdirSync, writeFileSync } from 'node:fs';
import { makeBuyer, verifySignal, INTENT } from '../lib/telegraph.js';

const [pool, chain = 'solana'] = process.argv.slice(2);
if (!pool) { console.error('usage: buy-once.mjs <pool> [chain]'); process.exit(2); }
const buyer = makeBuyer({ budgetUsd: 0.05 });
const r = await buyer.ask(INTENT, { pool, chain });
const sig = r.ok && r.body?.signal_hash ? await verifySignal(r.body.signal_hash) : null;
mkdirSync('evidence/receipts', { recursive: true });
const file = `evidence/receipts/${new Date().toISOString().replace(/[:.]/g, '-')}-once.json`;
writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), buyer: buyer.address, ...r, signalCheck: sig }, null, 1));
console.log(`status ${r.status} | ${r.ms} ms | buyer ${buyer.address}`);
console.log(JSON.stringify(r.body).slice(0, 700));
if (sig) console.log('signal verified by node:', sig.verified);
console.log('saved', file);
