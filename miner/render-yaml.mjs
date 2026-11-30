// Render the miner descriptors for a real base URL (web/miner/<template> -> web/miner/<rendered>, the files a registration
// points at). Prints the SHA-256 the registration commits to.
//   node miner/render-yaml.mjs https://paydate.vercel.app                 every descriptor
//   node miner/render-yaml.mjs https://paydate.vercel.app treasury-solana  one descriptor
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DESCRIPTORS } from './descriptors.mjs';

const [base, only] = process.argv.slice(2);
if (!/^https:\/\/[a-z0-9.-]+$/.test(base || '')) { console.error('usage: render-yaml.mjs https://host [template]'); process.exit(2); }
for (const d of DESCRIPTORS.filter((x) => !only || x.template.startsWith(only))) {
  const text = readFileSync(new URL(`../web/miner/${d.template}`, import.meta.url), 'utf8').replaceAll('__BASE_URL__', base);
  const target = new URL(`../web/miner/${d.rendered}`, import.meta.url);
  const before = existsSync(target) ? readFileSync(target, 'utf8') : null;
  writeFileSync(target, text);
  const sha = createHash('sha256').update(text).digest('hex');
  console.log(`${before === text ? 'unchanged' : 'wrote    '} web/miner/${d.rendered}  sha256 0x${sha}`);
}
