// Base58 for Solana keys and signatures, in the browser and in Node. Strict: an address is exactly 32 bytes.
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAP = new Map([...A].map((c, i) => [c, BigInt(i)]));

export function encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) { out = A[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b === 0) out = '1' + out; else break; }
  return out;
}

/** Bytes of a base58 string, or null when it is not base58. */
export function decode(s) {
  if (typeof s !== 'string' || !s || s.length > 128) return null;
  let n = 0n;
  for (const c of s) {
    const v = MAP.get(c);
    if (v === undefined) return null;
    n = n * 58n + v;
  }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n; }
  let lead = 0;
  for (const c of s) { if (c === '1') lead++; else break; }
  return Uint8Array.from([...new Array(lead).fill(0), ...bytes]);
}

export const isAddress = (s) => { const b = decode(String(s ?? '').trim()); return !!b && b.length === 32; };
export const isSignature = (s) => { const b = decode(String(s ?? '').trim()); return !!b && b.length === 64; };
