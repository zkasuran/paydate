// Calls every miner on every demo in the catalog against the real chains and prints one line each.
//   node scripts/smoke-miners.mjs                 all capabilities
//   node scripts/smoke-miners.mjs gas validator    just these
// Exit code 1 when a demo is refused or fails. Solana demos need the public Solana RPC and Jupiter, so a busy upstream can fail one.
import { CAPABILITIES } from '../web/js/catalog.js';
import { MODULES, failureBody } from '../lib/miners/index.js';

const only = process.argv.slice(2);
let bad = 0;
for (const cap of CAPABILITIES.filter((c) => !only.length || only.includes(c.name))) {
  for (const [label, demo] of cap.demos) {
    const params = { ...(cap.chains === 'solana' && cap.params.some((p) => p.name === 'chain') ? { chain: 'solana' } : {}), ...demo };
    const t = Date.now();
    try {
      const a = await MODULES[cap.name].answer(params);
      console.log(`ok   ${cap.name.padEnd(15)} ${label.slice(0, 44).padEnd(44)} ${String(a[cap.field] ?? a.status).slice(0, 22).padEnd(22)} ${Date.now() - t}ms`);
    } catch (e) {
      const f = failureBody(cap.name, e);
      // A demo that shows a refusal on purpose (a signature that never landed) is listed as such in its label.
      const expected = /never landed|refus/i.test(label);
      if (!expected) bad++;
      console.log(`${expected ? 'ok*  ' : 'FAIL '}${cap.name.padEnd(15)} ${label.slice(0, 44).padEnd(44)} ${f.body.error}: ${String(f.body.message).slice(0, 80)}`);
    }
  }
}
process.exit(bad ? 1 : 0);
