import { lineDiff } from './line-diff.js';

describe('lineDiff', () => {
  it('a new file is all additions against /dev/null', () => {
    const d = lineDiff('a.ts', null, 'one\ntwo\n');
    expect(d).toMatchObject({ added: 2, removed: 0 });
    expect(d.diff).toContain('--- /dev/null');
    expect(d.diff).toContain('+one\n+two');
  });
  it('a change shows the removed and added lines with context and correct hunk numbers', () => {
    const before = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
    const after = before.replace('line 6', 'line six');
    const d = lineDiff('a.ts', before, after);
    expect(d).toMatchObject({ added: 1, removed: 1 });
    expect(d.diff).toContain('@@ -3,7 +3,7 @@');
    expect(d.diff).toContain('-line 6\n+line six');
    expect(d.diff).not.toContain(' line 1\n'); // too far from the change: not shown
  });
  it('no change is an empty diff, and a huge file gets a plain note instead of a slow comparison', () => {
    expect(lineDiff('a.ts', 'x\n', 'x\n')).toMatchObject({ added: 0, removed: 0 });
    const big = 'x\n'.repeat(3000);
    expect(lineDiff('big.ts', big, big + 'y\n').diff).toContain('too large to compare');
  });
});
