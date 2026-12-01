// A promise cache with a time to live. A failed call is not kept, so the next caller tries again.
const store = new Map();

export function memo(key, ttlMs, fn) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = fn();
  store.set(key, { at: Date.now(), promise });
  promise.catch(() => { if (store.get(key)?.promise === promise) store.delete(key); });
  if (store.size > 100) store.clear();
  return promise;
}
export const clearMemo = () => store.clear();

/** A whole-number query parameter within bounds. */
export const intParam = (v, lo, hi, d) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
/** A number query parameter within bounds. */
export const numParam = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) && String(v).trim() !== '' ? Math.min(hi, Math.max(lo, n)) : d; };
export const boolParam = (v) => /^(1|true|yes|on)$/i.test(String(v ?? '').trim());
