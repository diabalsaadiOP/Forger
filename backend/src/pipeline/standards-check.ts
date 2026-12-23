/**
 * The hard limits of the engineering standards (backend/standards/general.md) that a program can check, run on what Dev changed.
 * A finding sends the work back to Dev with the reasons. Heuristics on purpose: they look at text, not at a syntax tree, so each rule is
 * written to be cheap and to avoid false alarms; when in doubt a rule stays quiet.
 */
export interface ChangedFile {
  path: string;
  content: string;
  /** The file did not exist before this change. */
  isNew: boolean;
  /** What the file held before, when it did. A problem the file already had is not blamed on this change: only a problem it adds or makes worse is. */
  before?: string | null;
}
export interface StandardsInput {
  files: ChangedFile[];
  /** The root package.json as it is now, when there is one. */
  packageJson?: string | null;
  /** A new codebase: the workspace has no source files besides the ones just written. The language rule applies only here (an existing JavaScript project is not forced to TypeScript). */
  allNew: boolean;
}
export interface StandardsIssue {
  rule: string;
  path?: string;
  message: string;
}

export const LIMITS = { component: 150, file: 300, fn: 40, hexColors: 3, testlessLines: 30 } as const;

const SOURCE = /\.(tsx?|jsx?|mjs|cjs)$/;
const COMPONENT = /\.(tsx|jsx)$/;
const TEST = /(\.(test|spec)\.[cm]?[jt]sx?$)|(__tests__\/)/;
const CONFIG = /(^|\/)[\w.-]*\.config\.[cm]?[jt]s$|(^|\/)(vite|webpack|rollup|jest|vitest|next|tailwind|postcss|eslint|babel|metro)[\w.-]*\.[cm]?[jt]s$/;
const TOKENS = /(tokens|theme|colors?|palette)\b/i;
const isSource = (p: string) => SOURCE.test(p) && !CONFIG.test(p);
const lines = (s: string) => s.split('\n').length - (s.endsWith('\n') ? 1 : 0);

/** A test file's assertions that could actually fail: not `assert(true)`, `expect(true).toBe(true)` or `strictEqual(true, true)`. */
function realAssertions(content: string): number {
  const trivial = /assert(\.(ok|strictEqual|equal|deepStrictEqual))?\(\s*(true|1)\s*(,\s*(true|1)\s*)?\)|expect\(\s*(true|1)\s*\)\.(toBe|toEqual)\(\s*(true|1)\s*\)|expect\(\s*true\s*\)\.toBeTruthy\(\)/g;
  const stripped = content.replace(trivial, '');
  return (stripped.match(/\b(assert[.(]|expect\(|\.should\b|t\.(is|true|deepEqual|throws)\()/g) ?? []).length;
}

const NOT_A_FUNCTION = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'return', 'else', 'do', 'try']);
const FN_START = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)|^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=>{]+)?=>\s*\{|^\s*(?:(?:public|private|protected|static|async)\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/;

/** Functions longer than the limit: name and length. Braces are counted from the line that opens the function. React components (PascalCase) are left to the file limit. */
export function longFunctions(content: string, limit: number): { name: string; length: number }[] {
  const ls = content.split('\n');
  const found: { name: string; length: number }[] = [];
  for (let i = 0; i < ls.length; i++) {
    const m = FN_START.exec(ls[i]!);
    const name = m?.[1] ?? m?.[2] ?? m?.[3];
    if (!name || NOT_A_FUNCTION.has(name) || /^[A-Z]/.test(name)) continue;
    let depth = 0;
    let opened = false;
    let end = -1;
    for (let j = i; j < ls.length && end < 0; j++) {
      for (const ch of ls[j]!.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""')) {
        if (ch === '{') {
          depth++;
          opened = true;
        } else if (ch === '}' && --depth === 0 && opened) end = j;
      }
    }
    if (end >= 0 && end - i + 1 > limit) found.push({ name, length: end - i + 1 });
  }
  return found;
}

interface PackageJson {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}
function parsePackage(text: string | null | undefined): PackageJson | null {
  try {
    return text ? (JSON.parse(text) as PackageJson) : null;
  } catch {
    return null; // a broken package.json is its own problem for the install step
  }
}

const count = (text: string | null | undefined, re: RegExp): number => (text ? (text.match(re)?.length ?? 0) : 0);
/** The file has more of this than before: a problem this change adds (an old one is left for whoever fixes that file). */
const grew = (f: ChangedFile, re: RegExp): boolean => count(f.content, re) > count(f.before, re);

export function checkStandards({ files, packageJson, allNew: newCodebase }: StandardsInput): StandardsIssue[] {
  const out: StandardsIssue[] = [];
  const add = (rule: string, message: string, path?: string) => out.push({ rule, message, ...(path ? { path } : {}) });
  const source = files.filter((f) => isSource(f.path) && !TEST.test(f.path));
  const tests = files.filter((f) => TEST.test(f.path));
  const pkg = parsePackage(packageJson);
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };

  for (const f of source) {
    const n = lines(f.content);
    const limit = COMPONENT.test(f.path) ? LIMITS.component : LIMITS.file;
    const was = f.before == null ? 0 : lines(f.before);
    if (n > limit && (f.isNew || n > was)) add('small-pieces', `${f.path} has ${n} lines; the limit is ${limit}. Split it by responsibility (${COMPONENT.test(f.path) ? 'components, hooks and helpers in their own files' : 'routes, services and data in their own files'}).`, f.path);
    const oldLong = new Map((f.before == null ? [] : longFunctions(f.before, LIMITS.fn)).map((x) => [x.name, x.length]));
    for (const fn of longFunctions(f.content, LIMITS.fn)) if (fn.length > (oldLong.get(fn.name) ?? 0)) add('small-pieces', `${f.path}: function ${fn.name} has ${fn.length} lines; the limit is ${LIMITS.fn}. Split it.`, f.path);
    const hex = count(f.content, /#[0-9a-fA-F]{6}\b/g);
    if (!TOKENS.test(f.path) && hex > LIMITS.hexColors && hex > count(f.before, /#[0-9a-fA-F]{6}\b/g)) add('no-magic-values', `${f.path} hard-codes colors as hex values. Use the design tokens (CSS variables or the Tailwind theme).`, f.path);
    if (grew(f, /\bconsole\.log\(/g)) add('names-and-comments', `${f.path} has console.log. Remove it, or use console.info/warn/error or a logger.`, f.path);
    if (grew(f, /(api[_-]?key|secret|password|token)\s*[:=]\s*['"][A-Za-z0-9_\-./+=]{16,}['"]/gi)) add('validate-at-edges', `${f.path} looks like it contains a secret in code. Read it from the environment.`, f.path);
    if (COMPONENT.test(f.path)) {
      if (grew(f, /<img\b(?![^>]*\balt=)/g)) add('accessible', `${f.path} has an <img> without alt text.`, f.path);
      if (grew(f, /<div\b[^>]*\bonClick=/g)) add('accessible', `${f.path} has a clickable <div>. Use a <button> or <a>.`, f.path);
    }
    if (newCodebase && /\.(jsx|js|mjs|cjs)$/.test(f.path)) add('typescript', `${f.path} is JavaScript. Write TypeScript (${f.path.endsWith('x') ? '.tsx' : '.ts'}) with strict on.`, f.path);
  }

  const reads = source.filter((f) => /\breq\.(body|query|params)\b|@Body\(|@Query\(/.test(f.content));
  if (reads.length && !['zod', 'valibot', 'joi', 'yup', 'class-validator', 'arktype'].some((d) => d in deps)) add('validate-at-edges', `${reads[0]!.path} reads request input but the project has no validation library. Parse every body and query with a Zod schema.`, reads[0]!.path);

  for (const t of tests) if (!realAssertions(t.content)) add('tests-can-fail', `${t.path} has no assertion that can fail (for example assert(true)). Test real behaviour.`, t.path);
  // lines this change adds: a new file counts whole, an edited one only by how much it grew (a one-line edit to a big file adds one line)
  const added = source.reduce((n, f) => n + (f.isNew || f.before == null ? lines(f.content) : Math.max(0, lines(f.content) - lines(f.before))), 0);
  if (!tests.length && added >= LIMITS.testlessLines) add('tests-can-fail', `The change adds ${added} lines of source and no test file. Add a test of real behaviour.`);

  if (pkg && (newCodebase || files.some((f) => f.path === 'package.json'))) {
    const scripts = pkg.scripts ?? {};
    const typed = newCodebase || files.some((f) => /\.tsx?$/.test(f.path)) || 'typescript' in deps;
    const missing = ['lint', ...(typed ? ['typecheck'] : []), 'test'].filter((s) => !scripts[s] && !(s === 'typecheck' && (scripts['type-check'] || scripts['check-types'])));
    if (missing.length) add('done-means-checked', `package.json has no ${missing.join(', ')} script${missing.length > 1 ? 's' : ''}. Add them (lint, typecheck as "tsc --noEmit", test) and make them pass.`);
    else if (/no test specified/i.test(scripts.test ?? '')) add('done-means-checked', 'The test script is the placeholder. Make it run the real tests.');
  }
  return out;
}

/** The issues as the feedback Dev receives: short, one line each, with the most useful first. */
export const issuesToFeedback = (issues: StandardsIssue[], max = 12): string =>
  `The engineering standards check failed. Fix each of these, keeping the change focused:\n${issues.slice(0, max).map((i) => `- ${i.message}`).join('\n')}${issues.length > max ? `\n- ...and ${issues.length - max} more of the same kinds.` : ''}`;
