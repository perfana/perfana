/**
 * Line diff in the shape `git diff` prints: removed and added lines, unchanged lines as context,
 * and a gap where unchanged lines were left out. Used by the report version dialog to show a
 * content change.
 */

export type DiffLine =
  | { kind: 'remove'; text: string }
  | { kind: 'add'; text: string }
  | { kind: 'same'; text: string }
  | { kind: 'gap' };

/** Unchanged lines shown on each side of a change, as `git diff` does by default. */
export const CONTEXT_LINES = 3;

// ponytail: an LCS table is n*m cells; past this, show the whole block as replaced rather than
// allocate a huge table. A report's text fields sit far below it.
const MAX_CELLS = 250_000;

/** Every line of both sides in order, each marked removed, added or unchanged. */
export function diffLines(before: string[], after: string[]): DiffLine[] {
  const n = before.length;
  const m = after.length;
  if (n * m > MAX_CELLS) {
    return [
      ...before.map((text): DiffLine => ({ kind: 'remove', text })),
      ...after.map((text): DiffLine => ({ kind: 'add', text })),
    ];
  }

  // lcs[i][j] = length of the common subsequence of before[i..] and after[j..].
  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] = before[i] === after[j]
        ? lcs[(i + 1) * width + j + 1] + 1
        : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }

  // A hunk is the run of changed lines between two unchanged ones. Like git, its removed lines
  // print before its added lines, whatever order the walk met them in.
  const out: DiffLine[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  const flush = () => {
    for (const text of removed) out.push({ kind: 'remove', text });
    for (const text of added) out.push({ kind: 'add', text });
    removed = [];
    added = [];
  };

  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) {
      flush();
      out.push({ kind: 'same', text: before[i]! });
      i++;
      j++;
    } else if (j < m && (i >= n || lcs[i * width + j + 1]! >= lcs[(i + 1) * width + j]!)) {
      added.push(after[j]!);
      j++;
    } else {
      removed.push(before[i]!);
      i++;
    }
  }
  flush();
  return out;
}

/**
 * The changed lines with up to `context` unchanged lines either side, and a gap wherever a run of
 * unchanged lines was left out. A run that reaches the start or end of the block is simply cut.
 */
export function withContext(lines: DiffLine[], context: number = CONTEXT_LINES): DiffLine[] {
  const keep = lines.map(() => false);
  lines.forEach((line, i) => {
    if (line.kind !== 'add' && line.kind !== 'remove') return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = true;
  });

  const out: DiffLine[] = [];
  let skipped = false;
  lines.forEach((line, i) => {
    if (!keep[i]) {
      skipped = true;
      return;
    }
    if (skipped && out.length > 0) out.push({ kind: 'gap' });
    skipped = false;
    out.push(line);
  });
  return out;
}

/** The diff lines for one field: a text pair line by line with context, anything else as one value each side. */
export function fieldDiffLines(from: unknown, to: unknown): DiffLine[] {
  if (typeof from === 'string' && typeof to === 'string') {
    return withContext(diffLines(from.split('\n'), to.split('\n')));
  }
  const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v) ?? 'null');
  const lines: DiffLine[] = [];
  if (from !== null && from !== undefined) lines.push({ kind: 'remove', text: show(from) });
  if (to !== null && to !== undefined) lines.push({ kind: 'add', text: show(to) });
  return lines;
}
