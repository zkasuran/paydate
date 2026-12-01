// Sign and upload one intent's evaluation rows to the Telegraph evaluation pool, as the docs describe
// (POST /api/evalpool/submissions, EIP-191 signature over intent, body hash, nonce and chain id).
//   node --env-file=.env.evaluator evaluator/upload.mjs --intent WALLET_BALANCE_CHECK_GENERAL           dry run
//   node --env-file=.env.evaluator evaluator/upload.mjs --intent WALLET_BALANCE_CHECK_GENERAL --send    upload
//   node --env-file=.env.evaluator evaluator/upload.mjs --intent WALLET_BALANCE_CHECK_GENERAL --status  row states
// The contributor key comes from EVALPOOL_PRIVATE_KEY in the environment only. It is never printed or written.
// The receipt holds counts, hashes and states, never row content: half of every pool is a hidden test set.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { curate } from './quality.js';
import { byName } from '../web/js/catalog.js';

export const NODE = process.env.TELEGRAPH_NODE || 'https://devnode.telegraphprotocol.com';
export const CHAIN_ID = 11155111; // the testnet node settles on Ethereum Sepolia

/** The exact five lines the node rebuilds and checks the signature against. No trailing newline. */
export function submissionMessage({ intent, bodySha256, nonce, chainId = CHAIN_ID }) {
  return ['Telegraph eval-pool submission v1', `intent_id: ${intent}`, `body_sha256: ${bodySha256}`, `nonce: ${nonce}`, `chain_id: ${chainId}`].join('\n');
}

/** Headers and URL for one signed upload. body is the exact bytes that will be sent. */
export async function signedUpload({ intent, body, account, nonce = randomBytes(16).toString('hex') }) {
  const bodySha256 = createHash('sha256').update(body).digest('hex');
  const signature = await account.signMessage({ message: submissionMessage({ intent, bodySha256, nonce }) });
  const url = `${NODE}/api/evalpool/submissions?intent_id=${encodeURIComponent(intent)}&submitter=${account.address}`;
  return { url, bodySha256, nonce, headers: { 'content-type': 'application/x-ndjson', 'x-evalpool-signature': signature, 'x-evalpool-nonce': nonce } };
}

async function main() {
  const args = process.argv.slice(2);
  const raw = args[args.indexOf('--intent') + 1];
  const intent = byName[raw]?.intent || raw;
  if (!/^[A-Z0-9_]+$/.test(intent || '')) { console.error('usage: upload.mjs --intent <INTENT> [--file rows.jsonl] [--send | --status]'); process.exit(2); }
  const key = process.env.EVALPOOL_PRIVATE_KEY || '';
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) { console.error('set EVALPOOL_PRIVATE_KEY (the contributor key the rows are credited to) in an env file'); process.exit(2); }
  const account = privateKeyToAccount(key);

  if (args.includes('--status')) {
    const mine = await (await fetch(`${NODE}/api/evalpool/submissions/mine?submitter=${account.address}&intent_id=${intent}&limit=5000`)).json();
    const states = {};
    for (const r of mine.rows || []) { const k = r.reason_code ? `${r.status}:${r.reason_code}` : r.status; states[k] = (states[k] || 0) + 1; }
    const pool = await (await fetch(`${NODE}/api/evalpool/status?intent_id=${intent}`)).json();
    console.log(JSON.stringify({ submitter: account.address, intent, my_rows: mine.count ?? 0, my_states: states, pool: { by_state: pool.by_state, submitters: pool.submitters, active_snapshot_epoch: pool.active_snapshot?.activation_epoch, current_epoch: pool.current_epoch } }, null, 1));
    return;
  }

  const file = args.includes('--file') ? args[args.indexOf('--file') + 1] : new URL(`../private/evalpool/${intent}.jsonl`, import.meta.url);
  const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const { kept, dropped } = curate(rows, intent);
  if (dropped.length) { console.error(`stop: ${dropped.length} row(s) fail the local checks, rebuild first:\n${dropped.slice(0, 5).map((d) => `- ${d.reasons.join(', ')}`).join('\n')}`); process.exit(1); }
  const body = Buffer.from(kept.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const pool = await (await fetch(`${NODE}/api/evalpool/status?intent_id=${intent}`)).json().catch(() => ({}));
  const up = await signedUpload({ intent, body, account });
  console.log(`intent      ${intent}\nsubmitter   ${account.address}\nrows        ${kept.length} (${body.length} bytes, sha256 ${up.bodySha256})\npool now    ${JSON.stringify(pool.by_state || {})}, ${pool.submitters ?? '?'} contributors, epoch ${pool.current_epoch ?? '?'}`);
  if (!args.includes('--send')) { console.log('\ndry run only. Nothing was sent. Add --send to upload.'); return; }
  const res = await fetch(up.url, { method: 'POST', headers: up.headers, body });
  const text = await res.text();
  let response; try { response = JSON.parse(text); } catch { response = { raw: text.slice(0, 400) }; }
  const receipt = { intent, submitter: account.address, nonce: up.nonce, rows: kept.length, bytes: body.length, body_sha256: up.bodySha256, url: up.url, at: new Date().toISOString(), http: res.status, response };
  mkdirSync(new URL('../evidence/', import.meta.url), { recursive: true });
  const out = `evidence/evalpool-upload-${intent}-${receipt.at.replace(/[:.]/g, '-')}.json`;
  writeFileSync(new URL(`../${out}`, import.meta.url), JSON.stringify(receipt) + '\n');
  console.log(`HTTP ${res.status} ${JSON.stringify(response).slice(0, 400)}\nsaved ${out}`);
  if (!res.ok) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
