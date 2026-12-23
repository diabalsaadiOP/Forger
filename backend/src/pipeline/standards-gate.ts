import type { SandboxSession } from '../sandbox/sandbox-session.js';
import { checkStandards, type ChangedFile, type StandardsIssue } from './standards-check.js';

const MAX_FILES = 200;
const MAX_FILE_BYTES = 250_000;
const SCRIPT_TIMEOUT_MS = 180_000;
const TAIL = 700;

/** The paths the diff creates (`new file mode`), so a rewritten file is not mistaken for a new one. */
export const newPaths = (diff: string): Set<string> => new Set([...diff.matchAll(/^diff --git a\/.+? b\/(.+)\nnew file mode/gm)].map((m) => m[1]!));

/** What an existing file held at the commit the sandbox cloned, so only what the change adds is blamed on it. Unknown (undefined) when it cannot be read. */
async function baseContent(session: SandboxSession, path: string): Promise<string | undefined> {
  if (!session.baseCommit || !/^[\w./@+-]+$/.test(path) || path.startsWith('-')) return undefined; // the path goes into a shell command: only plain paths
  const r = await session.run(`git show ${session.baseCommit}:${path}`, { timeoutMs: 20_000 }).catch(() => null);
  return r && r.exitCode === 0 && !r.truncated ? r.stdout : undefined;
}

/**
 * The hard limits of the engineering standards, applied to what Dev changed in the workspace: the program checks (size, tests that can
 * fail, tokens, accessibility, validation, scripts), then the project's own `lint` and `typecheck` scripts are run. Nothing here is the
 * model's word: every finding is measured. Returns the findings; none means the change meets the standards.
 */
export async function runStandardsGate(session: SandboxSession, changed: { path: string; added: number }[], diff: string, signal?: AbortSignal): Promise<StandardsIssue[]> {
  const fresh = newPaths(diff);
  const files: ChangedFile[] = [];
  for (const f of changed.filter((c) => c.added > 0).slice(0, MAX_FILES)) {
    const read = await session.readFile(f.path).catch(() => null);
    if (!read || read.truncated || read.content.length > MAX_FILE_BYTES) continue;
    const isNew = fresh.has(f.path);
    files.push({ path: f.path, content: read.content, isNew, before: isNew ? null : await baseContent(session, f.path) });
  }
  const packageJson = (await session.readFile('package.json').catch(() => null))?.content ?? null;
  // a new codebase: nothing in the workspace is source code except what was just written
  const written = new Set(changed.map((c) => c.path));
  const listed = (await session.listFiles('.').catch(() => [] as string[])).map((p) => p.replace(/^\.\//, ''));
  const existingSource = listed.some((p) => /\.(tsx?|jsx?|mjs|cjs|py|go|rs|java|rb|php)$/.test(p) && !written.has(p) && !/(^|\/)[\w.-]*\.config\.[cm]?[jt]s$/.test(p));
  const issues = checkStandards({ files, packageJson, allNew: files.length > 0 && !existingSource });

  // done means checked: the project's own scripts must pass (the tests are QA's job)
  let scripts: Record<string, string> = {};
  try {
    scripts = (packageJson ? (JSON.parse(packageJson) as { scripts?: Record<string, string> }).scripts : undefined) ?? {};
  } catch {
    // an unreadable package.json is reported by the install step
  }
  for (const name of ['lint', 'typecheck', 'type-check']) {
    if (!scripts[name]) continue;
    const r = await session.run(`npm run ${name} --silent`, { timeoutMs: SCRIPT_TIMEOUT_MS, ...(signal ? { signal } : {}) }).catch(() => null);
    if (r && (r.exitCode !== 0 || r.timedOut)) {
      const out = `${r.stdout}\n${r.stderr}`.trim().slice(-TAIL);
      issues.push({ rule: 'done-means-checked', message: `npm run ${name} ${r.timedOut ? 'timed out' : `failed (exit ${r.exitCode})`}. Fix what it reports:\n${out}` });
    }
  }
  return issues;
}
