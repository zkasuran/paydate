// Small fetch wrapper: timeout, bounded retries on 429 and 5xx, size cap, JSON only.
export class HttpError extends Error {
  constructor(status, message) {
    super(message || `HTTP ${status}`);
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function getJson(url, { method = 'GET', body, timeoutMs = 9000, retries = 2, maxBytes = 8_000_000, signal } = {}) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    const onAbort = () => ac.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetch(url, {
        method,
        headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ac.signal,
      });
      if (res.status === 429 || res.status >= 500) {
        last = new HttpError(res.status, `${new URL(url).host} answered ${res.status}`);
      } else {
        const text = await res.text();
        if (text.length > maxBytes) throw Object.assign(new HttpError(502, 'response too large'), { code: 'too_large' });
        if (!res.ok) throw new HttpError(res.status, text.slice(0, 200));
        try { return JSON.parse(text); } catch { throw new HttpError(502, 'invalid JSON'); }
      }
    } catch (e) {
      if (e.code === 'too_large') throw e; // the same request would be just as large again
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) throw e;
      last = e.name === 'AbortError' ? new HttpError(504, `${new URL(url).host} timed out`) : e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    // A rate limit needs a longer pause than a blip.
    if (attempt < retries) await sleep((last?.status === 429 ? 1200 : 350) * 2 ** attempt + Math.random() * 200);
  }
  throw last;
}

/** Run async tasks with at most n in flight. Results keep order. */
export async function pool(tasks, n) {
  const out = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      try { out[i] = { ok: true, value: await tasks[i]() }; } catch (e) { out[i] = { ok: false, error: e }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, worker));
  return out;
}
