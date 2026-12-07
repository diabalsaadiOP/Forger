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

/**
 * Looks at the headers of a `git diff --binary` produced inside the sandbox (hostile data) and returns the reason it must not be
 * pushed, or null. Only header lines are read (never hunk bodies). Anything it cannot parse with certainty is refused.
 * shortcut: file names git would quote (non-ASCII, quotes, control characters) are refused, not decoded; decode them if real repos need it.
 */
export function inspectPatch(patch: string): string | null {
  let inHeader = false;
  let sawFile = false;
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      inHeader = true;
      sawFile = true;
      const rest = line.slice('diff --git '.length);
      if (rest.includes('"')) return 'the patch format is not supported';
      const same = samePath(rest);
      if (same !== null) {
        const why = badPath(same);
        if (why) return why;
      } // otherwise (rename or copy): the `rename`/`copy` header lines below name both paths
      continue;
    }
    if (!inHeader) continue;
    if (line.startsWith('@@') || line.startsWith('GIT binary patch') || line.startsWith('Binary files')) {
      inHeader = false;
      continue;
    }
    const mode = /^(?:new file mode|deleted file mode|old mode|new mode) (\d+)$/.exec(line) ?? /^index [0-9a-f.]+ (\d+)$/.exec(line);
    if (mode) {
      if (mode[1] === '120000') return 'it adds a symlink';
      if (mode[1] === '160000') return 'it adds a submodule';
    }
    const named = /^(?:rename from|rename to|copy from|copy to) (.+)$/.exec(line);
    if (named) {
      if (named[1]!.includes('"')) return 'the patch format is not supported';
      const why = badPath(named[1]!);
      if (why) return why;
    }
    const side = /^(---|\+\+\+) (.+)$/.exec(line);
    const shown = side?.[2]?.replace(/\t$/, ''); // git adds a tab after names that contain spaces
    if (side && shown !== '/dev/null') {
      const p = stripPrefix(shown!, side[1] === '---' ? 'a/' : 'b/');
      if (p === null || shown!.includes('"')) return 'the patch format is not supported';
      const why = badPath(p);
      if (why) return why;
    }
  }
  return sawFile ? null : 'the patch format is not supported';
}
