// Render the miner descriptor for a real base URL into web/miner/paydate-solana-pool-depth.yaml (the file the registration points at).
//   node miner/render-yaml.mjs https://paydate.vercel.app
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const base = process.argv[2];
if (!/^https:\/\/[a-z0-9.-]+$/.test(base || '')) { console.error('usage: render-yaml.mjs https://host'); process.exit(2); }
const text = readFileSync(new URL('../web/miner/liquidity-solana.yaml', import.meta.url), 'utf8').replaceAll('__BASE_URL__', base);
writeFileSync(new URL('../web/miner/paydate-solana-pool-depth.yaml', import.meta.url), text);
console.log(`wrote web/miner/paydate-solana-pool-depth.yaml  sha256 0x${createHash('sha256').update(text).digest('hex')}`);
