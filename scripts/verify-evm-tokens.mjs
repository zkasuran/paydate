// Checks every address in lib/evm-tokens.js against its chain: symbol and decimals must match the list. Run: node scripts/verify-evm-tokens.mjs
import { TOKENS } from '../lib/evm-tokens.js';
import { erc20Info } from '../lib/evm.js';

const norm = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// A few contracts spell the symbol differently from the name used here.
const ALT = { USDT: ['USDT', 'USDT0', 'USD0'], USDE: ['USDE'], STETH: ['STETH'], WSTETH: ['WSTETH'], USDC: ['USDC', 'USDCE', 'USDBC'], WPOL: ['WPOL', 'WMATIC'], CBBTC: ['CBBTC'], WETH: ['WETH'], PYUSD: ['PYUSD'], USDS: ['USDS'] };
let bad = 0;
let n = 0;
for (const [chain, list] of Object.entries(TOKENS)) {
  for (const [sym, [addr, dec]] of Object.entries(list)) {
    n++;
    try {
      const info = await erc20Info(chain, addr);
      const want = ALT[sym] || [sym];
      const ok = want.includes(norm(info.symbol)) && info.decimals === dec;
      if (!ok) { bad++; console.log(`MISMATCH ${chain} ${sym} ${addr}: symbol ${info.symbol} decimals ${info.decimals} (expected ${dec})`); }
    } catch (e) { bad++; console.log(`FAILED ${chain} ${sym}: ${e.message}`); }
  }
}
console.log(`${n - bad} of ${n} token addresses match their chain`);
process.exit(bad ? 1 : 0);
