// CSV in and out with RFC 4180 quoting. A text cell a spreadsheet would run as a formula gets a leading quote mark.

export function cell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const line = (cells) => cells.map(cell).join(',');
export const toCsv = (header, rows) => `${[header, ...rows].map(line).join('\r\n')}\r\n`;

/** Undo the formula guard on import. */
export const unguard = (s) => String(s ?? '').replace(/^'(?=[=+\-@])/, '');

/** Rows of cells. The delimiter (comma, semicolon or tab) is taken from the first line. Blank rows are dropped. */
export function parseCsv(text, { maxRows = 1000 } = {}) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 1)[0] || '';
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let c = '';
  let quoted = false;
  let wasQuoted = false;
  const endCell = () => { row.push(wasQuoted ? c : c.trim()); c = ''; wasQuoted = false; };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { c += '"'; i++; } else quoted = false; }
      else c += ch;
    } else if (ch === '"' && c.trim() === '') { quoted = true; wasQuoted = true; c = ''; }
    else if (ch === delim) endCell();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endCell();
      rows.push(row);
      row = [];
      if (rows.length >= maxRows) break;
    } else c += ch;
  }
  if (c !== '' || row.length) { endCell(); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ''));
}
