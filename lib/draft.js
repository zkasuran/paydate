// Build the unsigned swap a Squads multisig can import. Paydate never signs and never sends.
import { getJson } from './http.js';
import { USDC } from './jupiter.js';
import { toBase58 } from './pools.js';

const BASE = process.env.JUPITER_BASE || 'https://lite-api.jup.ag';

function readShortVec(buf, off) {
  let len = 0; let size = 0;
  for (;;) { const b = buf[off + size]; len |= (b & 0x7f) << (7 * size); size++; if (!(b & 0x80)) break; if (size > 3) throw new Error('bad short vec'); }
  return [len, size];
}

/** Split a serialized versioned transaction into its message bytes. Returns the version, fee payer and message. */
export function parseTransaction(base64) {
  const buf = Buffer.from(base64, 'base64');
  const [nsig, used] = readShortVec(buf, 0);
  const msgStart = used + nsig * 64;
  const message = buf.subarray(msgStart);
  const versioned = (message[0] & 0x80) !== 0;
  const hdr = versioned ? 1 : 0;
  const [nkeys, ksz] = readShortVec(message, hdr + 3);
  const payer = toBase58(message.subarray(hdr + 3 + ksz, hdr + 3 + ksz + 32));
  return { version: versioned ? message[0] & 0x7f : 'legacy', signatures: nsig, signedAccounts: message[hdr], accountKeys: nkeys, feePayer: payer, message };
}

/** One tranche: sell `rawAmount` of `mint` for USDC from `vault`. Fresh quote, so it goes stale. Import it the same day. */
export async function draftSwap({ vault, mint, rawAmount, slippageBps = 50 }) {
  const quote = await getJson(`${BASE}/swap/v1/quote?inputMint=${mint}&outputMint=${USDC}&amount=${rawAmount}&slippageBps=${slippageBps}`, { timeoutMs: 9000, retries: 2 });
  if (!quote?.outAmount) throw Object.assign(new Error('no route for this size'), { code: 'no_route' });
  const built = await getJson(`${BASE}/swap/v1/swap`, { method: 'POST', body: { quoteResponse: quote, userPublicKey: vault, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true }, timeoutMs: 15000, retries: 1 });
  if (!built?.swapTransaction) throw Object.assign(new Error('swap builder returned nothing'), { code: 'no_tx' });
  const tx = parseTransaction(built.swapTransaction);
  if (tx.feePayer !== vault) throw Object.assign(new Error('built transaction is not paid by the vault, refusing'), { code: 'bad_payer' });
  return {
    vault, mint, inAmount: quote.inAmount, expectedUsdc: Number(quote.outAmount) / 1e6, minUsdc: Number(quote.otherAmountThreshold) / 1e6,
    priceImpactPct: Number(quote.priceImpactPct) * 100, route: (quote.routePlan || []).map((l) => `${l.swapInfo.label} ${l.percent}%`),
    expiresNote: 'Quote is live. Import and approve within a few minutes, or ask for a fresh draft.',
    transactionBase64: built.swapTransaction,
    messageBase58: toBase58(tx.message),
    lastValidBlockHeight: built.lastValidBlockHeight ?? null,
    checks: { version: tx.version, feePayerIsVault: true, signaturesRequired: tx.signedAccounts },
  };
}
