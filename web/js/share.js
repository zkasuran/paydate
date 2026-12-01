// A plan travels to co-signers inside a link: /today#share=<payload>. The payload sits in the fragment, so it never
// reaches a server log. It is the saved plan as JSON, deflated where the browser can, then base64url.

const toB64u = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (s) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export const MAX_PAYLOAD = 60_000;

/** "z…" when compressed, "j…" when not. */
export async function encodeShare(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, ...obj }));
  if (typeof CompressionStream === 'function') return `z${toB64u(await pipe(bytes, new CompressionStream('deflate-raw')))}`;
  return `j${toB64u(bytes)}`;
}

/** The object in a payload, or throws with a message a person can act on. */
export async function decodeShare(payload) {
  const p = String(payload || '');
  if (p.length < 2 || p.length > MAX_PAYLOAD || !/^[zj][A-Za-z0-9_-]+$/.test(p)) throw new Error('This share link is damaged. Ask for it again.');
  let bytes;
  try {
    bytes = fromB64u(p.slice(1));
    if (p[0] === 'z') {
      if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot open compressed links.');
      bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    }
  } catch (e) { throw new Error(e.message.includes('browser') ? e.message : 'This share link is damaged. Ask for it again.'); }
  if (bytes.length > 400_000) throw new Error('This share link is too large.');
  let obj;
  try { obj = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error('This share link is damaged. Ask for it again.'); }
  if (!obj || obj.v !== 1) throw new Error('This share link was made by a newer version of Paydate.');
  return obj;
}

/** Link to a plan, opening on the Today page. */
export async function shareLink(plan, origin) {
  return `${origin}/today#share=${await encodeShare({ kind: 'plan', plan })}`;
}

/** The payload of the current page's fragment, or null. */
export const sharedPayload = (hash) => (/^#share=/.test(hash || '') ? hash.slice(7) : null);
