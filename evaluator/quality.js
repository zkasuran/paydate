// Local versions of the evaluation pool's row checks (docs: Contribute Evaluation Data), so a file is fixed before upload.
// The node normalises prompts (NFC, whitespace collapsed), refuses near-duplicates at 85% similarity, and limits lengths.

export const LIMITS = { promptMin: 16, promptMax: 16000, answerMin: 8, answerMax: 32000, rowBytes: 64 * 1024, nearDuplicate: 0.85 };
const LABELS = new Set(['preference_pair', 'ground_truth', 'graded_exemplar']);

export const normalize = (s) => String(s).normalize('NFC').replace(/\s+/g, ' ').trim();

/** Character trigram set of a normalised, lower-cased string. */
function grams(s) {
  const t = normalize(s).toLowerCase();
  const out = new Set();
  for (let i = 0; i + 3 <= t.length; i++) out.add(t.slice(i, i + 3));
  return out;
}

/** Jaccard similarity of two prompts' trigrams, 0..1. A stand-in for the node's own measure, which is not published. */
export function similarity(a, b) {
  const x = grams(a);
  const y = grams(b);
  let inter = 0;
  for (const g of x) if (y.has(g)) inter++;
  return inter / (x.size + y.size - inter || 1);
}

/** Problems with one row, as the node would report them. Empty array means the row should be admitted. */
export function rowProblems(row, intent) {
  const p = [];
  const line = JSON.stringify(row);
  if (Buffer.byteLength(line) > LIMITS.rowBytes) p.push('row over 64 KiB');
  if (/\u0000/.test(line)) p.push('NUL character');
  if (row.intent_id && row.intent_id !== intent) p.push('intent_id does not match');
  const kind = row.label_kind || 'preference_pair';
  if (!LABELS.has(kind)) p.push('unknown_label_kind');
  const prompt = normalize(row.prompt || '');
  if (prompt.length < LIMITS.promptMin) p.push('prompt too_short');
  if (prompt.length > LIMITS.promptMax) p.push('prompt too_long');
  const chosen = normalize(row.chosen || '');
  const rejected = normalize(row.rejected || '');
  if (chosen.length < LIMITS.answerMin) p.push('chosen too_short');
  if (chosen.length > LIMITS.answerMax || rejected.length > LIMITS.answerMax) p.push('answer too_long');
  if (kind === 'preference_pair' && rejected.length < LIMITS.answerMin) p.push('rejected too_short');
  if (rejected && chosen === rejected) p.push('identical_answers');
  // eslint-disable-next-line no-control-regex
  if (/[\u0001-\u0008\u000b\u000c\u000e-\u001f]/.test(row.prompt + row.chosen + row.rejected)) p.push('control_chars');
  if (!/\d/.test(chosen)) p.push('schema_mismatch: the answer is a number but chosen states none');
  return p;
}

/**
 * Keep rows that pass and are not near-duplicates of an earlier kept row (or of `existing` prompts).
 * Returns {kept, dropped: [{row, reasons}]}.
 */
export function curate(rows, intent, { existing = [], threshold = 0.8 } = {}) {
  const kept = [];
  const dropped = [];
  const seen = existing.map(normalize);
  for (const row of rows) {
    const reasons = rowProblems(row, intent);
    const prompt = normalize(row.prompt || '');
    if (seen.includes(prompt)) reasons.push('duplicate_case');
    else {
      const worst = seen.reduce((m, s) => Math.max(m, similarity(s, prompt)), 0);
      if (worst >= threshold) reasons.push(`near_duplicate (${worst.toFixed(2)})`);
    }
    if (reasons.length) dropped.push({ row, reasons });
    else { kept.push(row); seen.push(prompt); }
  }
  return { kept, dropped };
}
