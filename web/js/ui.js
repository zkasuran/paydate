import { formatHours } from './model.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Build a DOM node. Text goes in as text nodes only, never as HTML. */
export function h(tag, attrs, ...kids) {
  const node = tag === 'svg' || tag === 'path' || tag === 'circle' || tag === 'rect' || tag === 'line' || tag === 'g' || tag === 'text' || tag === 'polyline'
    ? document.createElementNS(SVG_NS, tag)
    : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.setAttribute('class', v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }
/** Replace a node's children. Unlike native append(), skips null and false, which append() would print as text. */
export function fill(node, ...kids) {
  clear(node);
  for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid);
  return node;
}

export function money(usd) {
  if (!Number.isFinite(usd)) return 'n/a';
  if (usd >= 1e9) return `$${(usd / 1e9).toFixed(2)}B`;
  if (usd >= 1e6) return `$${(usd / 1e6).toFixed(usd >= 1e7 ? 1 : 2)}M`;
  if (usd >= 1e4) return `$${Math.round(usd / 1e3)}k`;
  if (usd >= 1e3) return `$${(usd / 1e3).toFixed(1)}k`;
  return `$${Math.round(usd)}`;
}
export const moneyFull = (usd) => `$${Math.round(usd).toLocaleString('en-US')}`;
/** A pay amount: exact to the cent, cents shown only when there are some. $1,250.50, $7,000. */
export function usdc(x) {
  const c = Math.round(x * 100) / 100;
  return `$${c.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(c) ? 0 : 2, maximumFractionDigits: 2 })}`;
}
export const pct = (x, d = 2) => (x == null || !Number.isFinite(x) ? 'n/a' : `${x.toFixed(d)}%`);
export const shortAddr = (a) => (a && a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a || '');
export const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export { formatHours };

export function grade(letter, size = '') {
  const l = letter || '?';
  return h('span', { class: `grade ${size} ${/^[A-E]$/.test(l) ? `g-${l}` : 'g-unknown'}`, 'aria-label': `Grade ${l}` }, l);
}

const icons = {
  sun: 'M12 4V2m0 20v-2m8-8h2M2 12h2m13.7-5.7 1.4-1.4M4.9 19.1l1.4-1.4m0-11.4L4.9 4.9m14.2 14.2-1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  chev: 'M6 9l6 6 6-6',
  bell: 'M6 9a6 6 0 1 1 12 0c0 6 2 7 2 7H4s2-1 2-7m4 11a2 2 0 0 0 4 0',
  wallet: 'M3 7a2 2 0 0 1 2-2h13v4M3 7v10a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2zm13 6h2',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  x: 'M6 6l12 12M18 6 6 18',
};
export function icon(name) {
  return h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, h('path', { d: icons[name] }));
}

function logo() {
  return h('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' },
    h('rect', { x: '2', y: '2', width: '28', height: '28', rx: '8', fill: 'var(--acc)' }),
    h('path', { d: 'M9 21h7a4 4 0 0 0 4-4v-6m0 0-3 3m3-3 3 3', fill: 'none', stroke: 'var(--acc-ink)', 'stroke-width': '2.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

const MENU = [
  { label: 'Product', items: [
    { href: '/treasury', title: 'Treasury', text: 'Holdings, how fast each one sells, risks and payroll runway' },
    { href: '/team', title: 'Team', text: 'Contributors, pay schedule and the payday payout' },
    { href: '/plan', title: 'Plan a payroll', text: 'Raise next payday in USDC without dumping the treasury' },
    { href: '/today', title: 'Today', text: 'This morning\'s sales and payouts, drafted for your multisig' },
    { href: '/report', title: 'Report', text: 'What was raised, at what cost and who was paid' },
  ] },
  { label: 'Check before you pay', items: [
    { href: '/stablecoins', title: 'Stablecoin watch', text: 'Price against the peg, supply and what the contract says' },
    { href: '/rails', title: 'Payment rails', text: 'What a USDC payout costs on each chain right now' },
    { href: '/staking', title: 'Staking desk', text: 'Pick a validator for treasury SOL, check an Ethereum validator' },
    { href: '/infra', title: 'Endpoint health', text: 'Is a site up, when does its certificate expire, which nodes are healthy' },
  ] },
  { label: 'Network', items: [
    { href: '/evidence', title: 'What we bought', text: 'Paid depth answers from Telegraph, scored against the chain' },
    { href: '/miner', title: 'Providers', text: 'Ten miners on Solana and seven EVM chains you can call and register' },
    { href: '/evaluator', title: 'Evaluator', text: 'A scoring rule and evaluation data for each intent' },
  ] },
  { label: 'Developers', items: [
    { href: '/agents', title: 'Agents', text: 'MCP server, OpenAPI file, agent card and a local buying kit' },
    { href: '/docs', title: 'API', text: 'Treasury, draft, miner and intelligence endpoints' },
    { href: '/method', title: 'How the plan works', text: 'The cost model, the window and what it leaves out' },
  ] },
];

export function mountShell(active) {
  const top = $('#shell-top');
  const foot = $('#shell-foot');
  const items = MENU.map((cat) => {
    const btn = h('button', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, cat.label, h('svg', { class: 'chev', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.5', 'aria-hidden': 'true' }, h('path', { d: icons.chev })));
    const sub = h('ul', { class: 'sub', role: 'menu' }, cat.items.map((i) => h('li', { role: 'none' }, h('a', { role: 'menuitem', href: i.href, 'aria-current': i.href.split('#')[0] === active ? 'page' : null }, h('b', {}, i.title), h('span', {}, i.text)))));
    const li = h('li', {}, btn, sub);
    const set = (open) => { li.classList.toggle('open', open); btn.setAttribute('aria-expanded', String(open)); };
    // Mouse: open on enter, close a moment after leaving so the pointer can cross to the dropdown.
    li.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'mouse') return; clearTimeout(li._t); closeAll(li); li._hover = true; set(true); });
    li.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'mouse') return; li._hover = false; li._t = setTimeout(() => set(false), 180); });
    // A click that follows a hover keeps the menu open. Keyboard and touch toggle it.
    btn.addEventListener('click', (e) => {
      if (e.detail > 0 && li._hover) return;
      const o = !li.classList.contains('open');
      closeAll(li);
      set(o);
    });
    btn.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); set(true); sub.querySelector('a')?.focus(); } });
    sub.addEventListener('keydown', (e) => {
      const links = [...sub.querySelectorAll('a')];
      const i = links.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); links[(i + 1) % links.length].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); links[(i - 1 + links.length) % links.length].focus(); }
      if (e.key === 'Escape') { set(false); btn.focus(); }
    });
    li._set = set;
    return li;
  });
  const closeAll = (except) => items.forEach((li) => { if (li !== except) { clearTimeout(li._t); li._set(false); } });
  document.addEventListener('click', (e) => { if (!e.target.closest('.menu')) closeAll(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });

  const menu = h('ul', { class: 'menu', id: 'menu' }, items);
  const themeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Switch light or dark theme', 'aria-pressed': 'false' });
  const paintTheme = () => {
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    themeBtn.setAttribute('aria-pressed', String(dark));
    clear(themeBtn).append(icon(dark ? 'sun' : 'moon'));
  };
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('paydate:theme', next); } catch { /* storage may be blocked */ }
    paintTheme();
  });
  paintTheme();
  const burger = h('button', { class: 'icon-btn burger', type: 'button', 'aria-label': 'Menu', 'aria-controls': 'menu', 'aria-expanded': 'false' }, icon('menu'));
  burger.addEventListener('click', () => { const s = menu.classList.toggle('show'); burger.setAttribute('aria-expanded', String(s)); });
  clear(top).append(h('div', { class: 'wrap' },
    h('a', { class: 'brand', href: '/' }, logo(), 'Paydate'),
    menu,
    h('div', { class: 'top-right' }, h('a', { class: 'btn primary', href: '/plan' }, 'Plan a payroll'), themeBtn, burger)));
  clear(foot).append(h('div', { class: 'wrap' },
    h('div', {}, h('b', {}, 'Paydate'), ' · Read-only. It drafts, your multisig signs.'),
    h('div', {}, 'Quotes from Jupiter. Depth from Solana and Telegraph. ', h('a', { href: '/method' }, 'How the plan works'), ' · ', h('a', { href: '/docs' }, 'API'), ' · ', h('a', { href: '/agents' }, 'Agents')),
    h('div', { class: 'tiny' }, 'Plans use market depth at one moment. Testnet payments for the Telegraph purchases. Not financial advice.')));
}

/** Save text as a file. No network: the browser writes it from memory. */
export function download(name, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** A button that copies text and says so. text may be a function, called on click. */
export function copyButton(label, text, cls = 'btn') {
  const b = h('button', { class: cls, type: 'button' }, label);
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(typeof text === 'function' ? await text() : text); b.textContent = 'Copied'; }
    catch { b.textContent = 'Copy blocked by the browser'; }
    setTimeout(() => { b.textContent = label; }, 1800);
  });
  return b;
}

/** A card of {label, value, sub} figures. */
export const kpi = (title, big, sub) => h('div', { class: 'card sumcard' }, h('div', { class: 'muted small' }, title), h('div', { class: 'kpi' }, big), sub ? h('div', { class: 'muted small' }, sub) : null);

export function boundary(root, fn) {
  try {
    const r = fn();
    if (r && typeof r.catch === 'function') r.catch((e) => fail(root, e));
  } catch (e) { fail(root, e); }
}
function fail(root, e) {
  console.error(e);
  clear(root).append(h('div', { class: 'wrap section' }, h('div', { class: 'err', role: 'alert' }, 'Something broke on this page. Reload to try again. The rest of the site still works.')));
}
