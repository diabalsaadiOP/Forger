/** A unified diff of one file's text, for showing a change: three lines of context, and a plain summary when the file is too big to compare. */
const CONTEXT = 3;
const MAX_LINES = 2500;
const MAX_SHOWN = 400;

type Op = { t: ' ' | '+' | '-'; line: string };

function ops(a: string[], b: string[]): Op[] | null {
  if (a.length > MAX_LINES || b.length > MAX_LINES) return null;
  // the longest common subsequence, then walked once: simple, and fast enough for the file sizes a quick edit touches
  const w = b.length + 1;
  const lcs = new Uint16Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lcs[i * w + j] = a[i] === b[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
  const out: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ t: ' ', line: a[i]! });
      i++;
      j++;
    } else if (lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!) out.push({ t: '-', line: a[i++]! });
    else out.push({ t: '+', line: b[j++]! });
  }
  while (i < a.length) out.push({ t: '-', line: a[i++]! });
  while (j < b.length) out.push({ t: '+', line: b[j++]! });
  return out;
}

const split = (s: string) => (s === '' ? [] : s.replace(/\n$/, '').split('\n'));

export interface FileChange {
  diff: string;
  added: number;
  removed: number;
}

/** `before` is null for a new file. */
export function lineDiff(path: string, before: string | null, after: string): FileChange {
  const a = split(before ?? '');
  const b = split(after);
  const all = ops(a, b);
  if (!all) return { diff: `${path}: the file is too large to compare line by line (${a.length} to ${b.length} lines).`, added: b.length, removed: a.length };
  const added = all.filter((o) => o.t === '+').length;
  const removed = all.filter((o) => o.t === '-').length;
  const keep = Array.from({ length: all.length }, () => false);
  all.forEach((o, k) => {
    if (o.t !== ' ') for (let d = -CONTEXT; d <= CONTEXT; d++) if (all[k + d]) keep[k + d] = true;
  });
  const lines: string[] = [before === null ? `--- /dev/null` : `--- a/${path}`, `+++ b/${path}`];
  let oldNo = 1;
  let newNo = 1;
  let k = 0;
  while (k < all.length) {
    if (!keep[k]) {
      if (all[k]!.t !== '+') oldNo++;
      if (all[k]!.t !== '-') newNo++;
      k++;
      continue;
    }
    const hunkOld = oldNo;
    const hunkNew = newNo;
    const body: string[] = [];
    let o = 0;
    let n = 0;
    for (; k < all.length && keep[k]; k++) {
      const op = all[k]!;
      body.push(`${op.t}${op.line}`);
      if (op.t !== '+') {
        o++;
        oldNo++;
      }
      if (op.t !== '-') {
        n++;
        newNo++;
      }
    }
    lines.push(`@@ -${hunkOld},${o} +${hunkNew},${n} @@`, ...body);
  }
  const shown = lines.length > MAX_SHOWN ? [...lines.slice(0, MAX_SHOWN), `… ${lines.length - MAX_SHOWN} more lines`] : lines;
  return { diff: shown.join('\n'), added, removed };
}
