import { h, $, clear, mountShell, boundary, kpi } from './ui.js';
import { getIntel, num, chip, loading, problem, demoRow, worthKnowing, fill, askTelegraph } from './intel-ui.js';

mountShell('/infra');
const root = $('#root');
const CHAINS = [['ethereum', 'Ethereum'], ['base', 'Base'], ['arbitrum', 'Arbitrum'], ['optimism', 'OP Mainnet'], ['polygon', 'Polygon'], ['avalanche', 'Avalanche'], ['bsc', 'BNB Chain'], ['solana', 'Solana']];

function urlView(d) {
  if (d.status == null) return h('div', { class: 'card' }, h('div', { class: 'row' }, chip('Down', 'bad'), h('b', {}, d.url)), h('p', { class: 'small mt' }, d.reason));
  const t = d.timing_ms;
  const sec = d.security_headers;
  return h('div', { class: 'stack' },
    h('div', { class: 'bigline' }, h('h2', {}, d.up ? 'Up' : 'Down'), chip(`HTTP ${d.status}`, d.up ? 'ok' : 'bad'), h('span', { class: 'muted small' }, d.final_url)),
    h('div', { class: 'summary4' },
      kpi('First byte', `${t.first_byte} ms`, d.up ? 'From the Paydate server' : 'Slow or failing'),
      kpi('Total', `${t.total} ms`, `${d.redirects} redirect${d.redirects === 1 ? '' : 's'}`),
      kpi('Certificate', d.tls ? `${d.tls.days_left} days` : 'None', d.tls ? `${d.tls.valid ? 'Trusted' : 'Not trusted'} · ${d.tls.issuer || 'unknown issuer'}` : 'Plain http'),
      kpi('Server', d.server || 'n/a', d.content_type?.split(';')[0] || '')),
    h('div', { class: 'cols2' },
      h('div', { class: 'card' }, h('h3', {}, 'Timings'),
        h('table', { class: 'tbl' }, h('tbody', {}, [['DNS lookup', t.dns], ['TCP connect', t.connect], ['TLS handshake', t.tls], ['First byte', t.first_byte], ['Whole response', t.total]].map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', { class: 'num' }, v == null ? 'n/a' : `${v} ms`)))))),
      h('div', { class: 'card' }, h('h3', {}, 'Security headers'),
        h('div', { class: 'pill-row' }, [['HSTS', sec.hsts], ['Content security policy', sec.csp], ['No sniffing', sec.x_content_type_options], ['Frame protection', sec.frame_protection]].map(([k, ok]) => chip(`${k}: ${ok ? 'yes' : 'no'}`, ok ? 'ok' : ''))),
        d.tls ? h('p', { class: 'small muted mt' }, `Certificate for ${d.tls.names.slice(0, 3).join(', ') || d.tls.subject}. Valid ${d.tls.valid_from.slice(0, 10)} to ${d.tls.valid_to.slice(0, 10)}, ${d.tls.protocol || 'TLS'}.`) : null)),
    worthKnowing(d.flags),
    d.tls ? askTelegraph('infra', { url: d.url }, 'Ask Telegraph about the certificate') : null);
}

function rpcView(d) {
  return h('div', { class: 'stack' },
    h('div', { class: 'bigline' }, h('h2', {}, `${d.healthy} of ${d.total} healthy`), h('span', { class: 'muted small' }, d.head_block ? `Head ${num(d.head_block)}` : '')),
    h('div', { class: 'card' }, h('div', { class: 'tablewrap' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['Node', 'State', 'Block', 'Behind', 'Speed'].map((t, i) => h('th', { class: i > 1 ? 'num' : '' }, t)))),
      h('tbody', {}, d.nodes.map((n) => h('tr', {},
        h('td', {}, n.host), h('td', {}, n.healthy ? chip('Healthy', 'ok') : n.ok ? chip(n.chain_id_ok === false ? 'Wrong chain' : 'Behind', 'warn') : n.limited ? chip('Rate limited', 'warn') : chip('Down', 'bad')),
        h('td', { class: 'num' }, num(n.block ?? n.slot)), h('td', { class: 'num' }, n.lag_blocks ?? n.lag_slots ?? 'n/a'), h('td', { class: 'num' }, `${n.latency_ms} ms`)))))),
      h('p', { class: 'tiny muted mt' }, 'Paydate tries these nodes in turn and asks the two freshest at once, so one slow node does not stall a read.')));
}

boundary(root, async () => {
  const siteOut = h('div', { 'aria-live': 'polite' });
  const rpcOut = h('div', { 'aria-live': 'polite' });
  const url = h('input', { class: 'field', type: 'text', maxlength: '300', placeholder: 'https://example.com', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'URL to check' });
  const sel = h('select', { class: 'field', 'aria-label': 'Chain' }, CHAINS.map(([v, l]) => h('option', { value: v }, l)));
  const site = async (u) => { url.value = u; loading(siteOut, 'Connecting…'); const r = await getIntel('infra', { url: u }); if (!r.ok) return problem(siteOut, r.error); fill(siteOut, urlView(r.data)); };
  const nodes = async (c) => { sel.value = c; loading(rpcOut, 'Asking each node…'); const r = await getIntel('infra', { rpc: c }); if (!r.ok) return problem(rpcOut, r.error); fill(rpcOut, rpcView(r.data)); };
  sel.addEventListener('change', () => nodes(sel.value));
  clear(root).append(
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Check before you pay'), h('h1', { class: 'h-app' }, 'Is it up before payday?'))),
    h('p', { class: 'lede' }, 'Check that the site, API or wallet page your team uses answers and has a valid certificate. See which public RPC nodes are healthy for the chain you pay on.'),
    h('div', { class: 'card' }, h('h3', {}, 'Check a site or API'),
      h('form', { class: 'askrow mt', onsubmit: (e) => { e.preventDefault(); if (url.value.trim()) site(url.value.trim()); } }, url, h('button', { class: 'btn primary', type: 'submit' }, 'Check')),
      demoRow([['example.com', { u: 'https://example.com' }], ['Solana docs', { u: 'https://solana.com' }], ['Ethereum', { u: 'https://ethereum.org' }]], (p) => site(p.u)),
      h('p', { class: 'tiny muted mt' }, 'One request from the Paydate server. Private and reserved addresses are refused, only ports 80, 443, 8080 and 8443 are used and at most 64 KB are read.'),
      h('div', { class: 'mt' }, siteOut)),
    h('div', { class: 'card mt' }, h('h3', {}, 'Check the nodes'), h('div', { class: 'askrow mt' }, sel, h('button', { class: 'btn', type: 'button', onclick: () => nodes(sel.value) }, 'Refresh')), h('div', { class: 'mt' }, rpcOut)));
  nodes('ethereum');
  site('https://example.com');
});
