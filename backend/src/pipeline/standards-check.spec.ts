import { checkStandards, issuesToFeedback, longFunctions, type ChangedFile } from './standards-check.js';

const file = (path: string, content: string, isNew = true): ChangedFile => ({ path, content, isNew });
const rules = (files: ChangedFile[], extra: { packageJson?: string; allNew?: boolean } = {}) => checkStandards({ files, allNew: false, ...extra }).map((i) => i.rule);
const n = (count: number, line = 'const x = 1;') => `${Array.from({ length: count }, () => line).join('\n')}\n`;
const goodPkg = JSON.stringify({ scripts: { lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'vitest run' }, devDependencies: { typescript: '5', zod: '4' } });

describe('size limits', () => {
  it('a component file over 150 lines and another source file over 300 are flagged; the limits themselves are fine', () => {
    expect(rules([file('src/App.tsx', n(151))])).toContain('small-pieces');
    expect(rules([file('src/App.tsx', n(150))])).not.toContain('small-pieces');
    expect(rules([file('server/index.ts', n(301))])).toContain('small-pieces');
    expect(rules([file('server/index.ts', n(300))])).not.toContain('small-pieces');
  });
  it('finds a function over the limit by name, and leaves components to the file limit', () => {
    const long = `export function build(items: string[]) {\n${n(45, '  items.push("a");')}  return items;\n}\n`;
    expect(longFunctions(long, 40)).toEqual([{ name: 'build', length: 48 }]);
    expect(longFunctions(`export const total = (a: number[]) => {\n${n(45, '  a.push(1);')}  return a;\n};\n`, 40)[0]?.name).toBe('total');
    expect(longFunctions(`export function Screen() {\n${n(60, '  const a = 1;')}}\n`, 40)).toEqual([]); // a component
    expect(longFunctions('function ok() {\n  if (a) {\n    b();\n  }\n}\n', 40)).toEqual([]);
    expect(longFunctions(`function braces() {\n  const s = "}}}}";\n${n(5)}}\n`, 40)).toEqual([]); // braces in strings do not count
  });
});

describe('magic values, logging, secrets', () => {
  it('hex colors in a component are flagged past three, but not in a tokens file', () => {
    const colors = '#112233 #223344 #334455 #445566';
    expect(rules([file('src/Card.tsx', `const c = "${colors}";\n`)])).toContain('no-magic-values');
    expect(rules([file('src/tokens.ts', `export const c = "${colors}";\n`)])).not.toContain('no-magic-values');
  });
  it('console.log and a secret in code are flagged; console.error is not', () => {
    expect(rules([file('src/a.ts', 'console.log("x");\n')])).toContain('names-and-comments');
    expect(rules([file('src/a.ts', 'console.error("x");\n')])).not.toContain('names-and-comments');
    expect(rules([file('src/a.ts', 'const apiKey = "sk_live_abcdefghijklmnop1234";\n')])).toContain('validate-at-edges');
  });
});

describe('tests that can fail', () => {
  it('rejects a test with no real assertion, the one run-149 shipped', () => {
    const fake = `const test = require('node:test');\nconst assert = require('node:assert');\ntest('basic', () => {\n  assert.strictEqual(true, true);\n});\n`;
    expect(rules([file('server/app.test.js', fake)])).toContain('tests-can-fail');
    expect(rules([file('a.test.ts', 'expect(true).toBe(true);\n')])).toContain('tests-can-fail');
    expect(rules([file('a.test.ts', 'it("adds", () => { expect(add(1, 2)).toBe(3); });\n')])).not.toContain('tests-can-fail');
  });
  it('a change of 30 lines or more of source needs a test file; a small one does not', () => {
    expect(rules([file('src/a.ts', n(31))])).toContain('tests-can-fail');
    expect(rules([file('src/a.ts', n(5))])).not.toContain('tests-can-fail');
    expect(rules([file('src/a.ts', n(31)), file('src/a.test.ts', 'expect(a()).toBe(1);\n')])).not.toContain('tests-can-fail');
  });
});

describe('language, validation, accessibility, scripts', () => {
  it('JavaScript is refused in a new codebase only; an existing JavaScript project is left alone', () => {
    expect(rules([file('src/a.js', 'x();\n')], { allNew: true })).toContain('typescript');
    expect(rules([file('src/a.js', 'x();\n', false)], { allNew: false })).not.toContain('typescript');
    expect(rules([file('vite.config.js', 'export default {};\n')], { allNew: true })).not.toContain('typescript'); // tool config is fine
  });
  it('request input needs a validation library', () => {
    const route = file('server/routes.ts', 'app.post("/x", (req, res) => { use(req.body); });\n');
    expect(rules([route], { packageJson: JSON.stringify({ dependencies: { express: '4' } }) })).toContain('validate-at-edges');
    expect(rules([route], { packageJson: goodPkg })).not.toContain('validate-at-edges');
  });
  it('an image without alt and a clickable div are flagged', () => {
    expect(rules([file('src/A.tsx', 'export const A = () => <img src="a.png" />;\n')])).toContain('accessible');
    expect(rules([file('src/A.tsx', 'export const A = () => <img src="a.png" alt="" />;\n')])).not.toContain('accessible');
    expect(rules([file('src/A.tsx', 'export const A = () => <div onClick={go}>x</div>;\n')])).toContain('accessible');
  });
  it('a package.json needs lint, typecheck and test scripts, and the placeholder test is refused', () => {
    const issues = checkStandards({ files: [file('package.json', '{}')], allNew: true, packageJson: JSON.stringify({ scripts: { test: 'node --test' } }) });
    expect(issues.find((i) => i.rule === 'done-means-checked')?.message).toContain('lint, typecheck');
    expect(rules([file('package.json', '{}')], { allNew: true, packageJson: goodPkg })).not.toContain('done-means-checked');
    expect(rules([file('package.json', '{}')], { allNew: true, packageJson: JSON.stringify({ scripts: { lint: 'a', typecheck: 'b', test: 'echo "Error: no test specified" && exit 1' } }) })).toContain('done-means-checked');
  });
  it('a small change to an existing project that does not touch package.json is not asked for scripts', () => {
    expect(rules([file('src/a.ts', 'x();\n', false)], { packageJson: JSON.stringify({ scripts: {} }) })).toEqual([]);
  });
});

describe('the feedback', () => {
  it('lists the issues, most first, and says how many more there are', () => {
    const issues = Array.from({ length: 15 }, (_, i) => ({ rule: 'r', message: `problem ${i}` }));
    const text = issuesToFeedback(issues);
    expect(text).toContain('- problem 0');
    expect(text).toContain('...and 3 more');
    expect(text).not.toContain('problem 12');
  });
});

describe('only what a change adds or makes worse is blamed on it', () => {
  const big = (n: number) => `${Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`;
  const edit = (path: string, before: string, after: string): ChangedFile => ({ path, content: after, before, isNew: false });
  it('a small edit to a file that was already over the limit passes; making it bigger does not', () => {
    expect(rules([edit('src/App.tsx', big(400), big(400).replace('v1 = 1', 'v1 = 2'))])).not.toContain('small-pieces');
    expect(rules([edit('src/App.tsx', big(400), big(405))])).toContain('small-pieces');
    expect(rules([edit('src/App.tsx', big(400), big(380))])).not.toContain('small-pieces'); // shrinking is fine
  });
  it('an old console.log, hex color or long function is left alone; a new one is flagged', () => {
    const old = 'console.log("a");\n';
    expect(rules([edit('src/a.ts', old, `${old}const x = 1;\n`)])).not.toContain('names-and-comments');
    expect(rules([edit('src/a.ts', old, `${old}console.log("b");\n`)])).toContain('names-and-comments');
    const colors = '"#111111" "#222222" "#333333" "#444444"';
    expect(rules([edit('src/A.tsx', `const c = ${colors};\n`, `const c = ${colors};\nconst d = 1;\n`)])).not.toContain('no-magic-values');
    expect(rules([edit('src/A.tsx', `const c = ${colors};\n`, `const c = ${colors} + "#555555";\n`)])).toContain('no-magic-values');
    const longFn = (extra: number) => `export function build() {\n${n(44 + extra, '  items.push("a");')}}\n`;
    expect(rules([edit('src/a.ts', longFn(0), longFn(0))])).not.toContain('small-pieces');
    expect(rules([edit('src/a.ts', longFn(0), longFn(5))])).toContain('small-pieces');
  });
});

describe('how many lines a change adds', () => {
  it('a one-line edit to a big file does not need a test; growing it by 30 lines does', () => {
    const big = (n: number) => `${Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`;
    const edited = (before: string, after: string): ChangedFile => ({ path: 'src/a.ts', content: after, before, isNew: false });
    expect(rules([edited(big(761), big(761).replace('v1 = 1', 'v1 = 2'))])).not.toContain('tests-can-fail');
    expect(rules([edited(big(100), big(135))])).toContain('tests-can-fail');
  });
});
