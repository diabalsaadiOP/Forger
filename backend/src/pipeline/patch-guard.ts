/** The most the pipeline stores and pushes. */
export const PATCH_MAX_BYTES = 2 * 1024 * 1024;

const GIT_DIR = /^\.git[\s.]*$/i; // `.git`, `.GIT`, `.git.`, `.git ` (case-insensitive file systems)
const GIT_SHORT = /^git~\d+$/i; // 8.3 alias of `.git`
const GITMODULES = /^(\.gitmodules[\s.]*|gitmod~\d+)$/i;

/** Why a path may not be pushed, or null. `p` is a repo-relative path from a patch header. */
function badPath(p: string): string | null {
  if (!p || p.startsWith('/') || p.includes('\\') || Array.from({ length: p.length }, (_, i) => p.charCodeAt(i)).some((c) => c < 32)) return 'it uses an unsafe path';
  const parts = p.split('/');
  if (parts.some((s) => s === '..' || s === '.' || s === '')) return 'it uses an unsafe path';
  if (parts.some((s) => GIT_DIR.test(s) || GIT_SHORT.test(s))) return 'it touches git internals or hooks';
  if (parts.some((s) => GITMODULES.test(s))) return 'it touches .gitmodules';
  if (parts.length >= 2 && parts[0]!.toLowerCase() === '.github' && parts[1]!.toLowerCase() === 'workflows') return 'it touches .github/workflows/';
  return null;
}

/** `diff --git a/P b/P` for the common case where both sides are the same path; null when it is not that shape. */
function samePath(rest: string): string | null {
  if (!rest.startsWith('a/')) return null;
  const n = (rest.length - 5) / 2;
  if (!Number.isInteger(n) || n < 1) return null;
  const a = rest.slice(2, 2 + n);
  return rest.slice(2 + n) === ` b/${a}` ? a : null;
}

const stripPrefix = (side: string, prefix: 'a/' | 'b/'): string | null => (side.startsWith(prefix) ? side.slice(2) : null);

const UNSUPPORTED = 'the patch format is not supported';
const BINARY = 'binary changes are not pushed';
const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;
const EXTENDED = [/^(?:similarity|dissimilarity) index \d+%$/, /^index [0-9a-f]+\.\.[0-9a-f]+(?: \d+)?$/, /^(?:old|new) mode \d+$/, /^(?:new|deleted) file mode \d+$/];

/** Why one file-header line may not be pushed, `'ok'` when it is fine, or the unsupported marker. */
function checkHeaderLine(line: string): string {
  if (line.startsWith('GIT binary patch') || line.startsWith('Binary files ')) return BINARY;
  const mode = /^(?:new file mode|deleted file mode|old mode|new mode) (\d+)$/.exec(line) ?? /^index [0-9a-f.]+ (\d+)$/.exec(line);
  if (mode) {
    if (mode[1] === '120000') return 'it adds a symlink';
    if (mode[1] === '160000') return 'it adds a submodule';
  }
  const named = /^(?:rename from|rename to|copy from|copy to) (.+)$/.exec(line);
  if (named) return named[1]!.includes('"') ? UNSUPPORTED : (badPath(named[1]!) ?? 'ok');
  const side = /^(---|\+\+\+) (.+)$/.exec(line);
  if (side) {
    const shown = side[2]!.replace(/\t$/, ''); // git adds a tab after names that contain spaces
    if (shown === '/dev/null') return 'ok';
    const p = stripPrefix(shown, side[1] === '---' ? 'a/' : 'b/');
    return p === null || shown.includes('"') ? UNSUPPORTED : (badPath(p) ?? 'ok');
  }
  if (EXTENDED.some((re) => re.test(line))) return 'ok';
  return UNSUPPORTED; // a header line git does not write: do not guess
}

/**
 * Checks a `git diff --binary` made inside the sandbox (hostile data) and returns the reason it must not be pushed, or null.
 * It reads the patch the way `git apply` does: file headers, then hunks consumed by the line counts in their `@@` lines. A hunk
 * is never skipped over, so a file header placed after a finished hunk (which git apply would accept as another file) is seen.
 * Anything outside that structure is refused, and so are binary changes, whose blocks cannot be verified here.
 * shortcut: file names git would quote (non-ASCII, quotes, control characters) are refused, not decoded; decode them if real repos need it.
 */
export function inspectPatch(patch: string): string | null {
  const lines = patch.split('\n');
  if (lines.at(-1) === '') lines.pop();
  let i = 0;
  let sawFile = false;
  while (i < lines.length) {
    const head = lines[i]!;
    if (!head.startsWith('diff --git ')) return UNSUPPORTED; // text that belongs to no file section
    sawFile = true;
    i++;
    const rest = head.slice('diff --git '.length);
    if (rest.includes('"')) return UNSUPPORTED;
    const same = samePath(rest);
    if (same !== null) {
      const why = badPath(same);
      if (why) return why;
    } // otherwise (rename or copy): the `rename`/`copy` header lines name both paths
    // the extended header lines, up to the first hunk or the next file
    while (i < lines.length && !lines[i]!.startsWith('@@') && !lines[i]!.startsWith('diff --git ')) {
      const verdict = checkHeaderLine(lines[i]!);
      if (verdict !== 'ok') return verdict;
      i++;
    }
    // the hunks, each consumed by its counts
    while (i < lines.length && lines[i]!.startsWith('@@')) {
      const counts = HUNK.exec(lines[i]!);
      if (!counts) return UNSUPPORTED;
      let old = counts[1] === undefined ? 1 : Number(counts[1]);
      let added = counts[2] === undefined ? 1 : Number(counts[2]);
      i++;
      while (old > 0 || added > 0) {
        const line = lines[i];
        if (line === undefined) return UNSUPPORTED; // the hunk ends before its counts say so
        const c = line[0];
        if (c === '\\') {
          i++; // "\ No newline at end of file" belongs to the line before it and counts for nothing
          continue;
        }
        if (c === ' ') {
          old--;
          added--;
        } else if (c === '-') old--;
        else if (c === '+') added--;
        else return UNSUPPORTED;
        if (old < 0 || added < 0) return UNSUPPORTED;
        i++;
      }
      while (lines[i]?.startsWith('\\')) i++;
    }
  }
  return sawFile ? null : UNSUPPORTED;
}
