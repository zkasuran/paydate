import { h, money } from './ui.js';

const W = 640, H = 240, L = 56, R = 12, T = 16, B = 38;

/** Treasury value after each payday of a runway. A payday the treasury could not fund is drawn in red. */
export function runwayChart(r, unit = 'payday') {
  const c = r.cycles;
  if (!c.length) return h('p', { class: 'muted small' }, 'Nothing to chart: set a payroll above.');
  const max = Math.max(...c.map((x) => x.valueUsd)) || 1;
  const bw = (W - L - R) / c.length;
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const last = c.filter((x) => x.funded).at(-1);
  const svg = h('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Treasury value after each ${unit}. ${c.filter((x) => x.funded).length} funded${last ? `, ${money(last.valueUsd)} left after the last` : ''}.` });
  for (let i = 0; i <= 3; i++) { const v = (max / 3) * i; svg.append(h('line', { class: 'gr', x1: L, x2: W - R, y1: y(v), y2: y(v) }), h('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, money(v))); }
  const every = Math.max(1, Math.ceil(c.length / 12));
  c.forEach((x, i) => {
    const bx = L + i * bw + bw * 0.12;
    svg.append(h('rect', { class: x.funded ? 'bar pick' : 'bar miss', x: bx, y: y(Math.max(x.valueUsd, max * 0.004)), width: Math.max(1, bw * 0.76), height: Math.max(1, H - B - y(Math.max(x.valueUsd, max * 0.004))), rx: 2 }));
    if (i % every === 0 || i === c.length - 1) svg.append(h('text', { x: bx + bw * 0.38, y: H - B + 16, 'text-anchor': 'middle' }, String(x.n)));
  });
  svg.append(h('line', { class: 'ax', x1: L, x2: W - R, y1: H - B, y2: H - B }), h('text', { x: (L + W - R) / 2, y: H - 4, 'text-anchor': 'middle' }, `${unit} number: treasury value after it`));
  return svg;
}

/** Cost of the best plan for each window length. The picked window is filled. rows: [{days, costUsd|null}] */
export function windowChart(rows, picked) {
  const ok = rows.filter((r) => r.costUsd != null);
  if (!ok.length) return h('p', { class: 'muted small' }, 'No window length raises the money inside your cost limit.');
  const max = Math.max(...ok.map((r) => r.costUsd)) || 1;
  const bw = (W - L - R) / rows.length;
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const svg = h('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Cost of the best plan by number of selling days. One day costs ${money(ok[0].costUsd)}, ${picked} days cost ${money(rows.find((r) => r.days === picked)?.costUsd ?? 0)}.` });
  for (let i = 0; i <= 3; i++) { const v = (max / 3) * i; svg.append(h('line', { class: 'gr', x1: L, x2: W - R, y1: y(v), y2: y(v) }), h('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, money(v))); }
  rows.forEach((r, i) => {
    const x = L + i * bw + bw * 0.15;
    if (r.costUsd == null) { svg.append(h('text', { x: x + bw * 0.35, y: H - B - 6, 'text-anchor': 'middle' }, 'n/a')); }
    else svg.append(h('rect', { class: r.days === picked ? 'bar pick' : 'bar', x, y: y(r.costUsd), width: bw * 0.7, height: Math.max(1, H - B - y(r.costUsd)), rx: 3 }));
    svg.append(h('text', { x: x + bw * 0.35, y: H - B + 16, 'text-anchor': 'middle' }, String(r.days)));
  });
  svg.append(h('line', { class: 'ax', x1: L, x2: W - R, y1: H - B, y2: H - B }), h('text', { x: (L + W - R) / 2, y: H - 4, 'text-anchor': 'middle' }, 'days of selling before payday'));
  return svg;
}
