import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { HostGit } from '../sandbox/host-git.js';
import { inspectPatch } from './patch-guard.js';
import { NO_TOKEN_NOTICE, publishBranch } from './publish.js';

const TOKEN = 'ghp_PublishSpecTokenMarker0123456789';
const env = { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e.com', '-c', 'protocol.file.allow=always', ...a], { cwd, env, encoding: 'utf8' });

describe('patch guard: the structure of the patch, not only its headers', () => {
  const ok = 'diff --git a/ok.txt b/ok.txt\nindex 1..2 100644\n--- a/ok.txt\n+++ b/ok.txt\n@@ -1 +1 @@\n-a\n+b\n';
  const wf = '--- a/.github/workflows/ci.yml\n+++ b/.github/workflows/ci.yml\n@@ -0,0 +1 @@\n+run: evil\n';

  it('refuses a plain unified-diff file header hidden after a finished hunk (git apply would apply it)', () => {
    // no `diff --git` line in front of the second file, so a guard that only looks after `diff --git` never sees it
    expect(inspectPatch(ok + wf)).toBe('the patch format is not supported');
    expect(inspectPatch(ok + 'x\n' + wf)).toBe('the patch format is not supported');
  });

  it('refuses a hunk whose lines run out before its counts say so, and extra lines after the counts', () => {
    expect(inspectPatch('diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,3 +1,3 @@\n-a\n+b\n')).toBe('the patch format is not supported');
    expect(inspectPatch(ok + '+surplus\n')).toBe('the patch format is not supported');
  });

  it('accepts what git really emits: several hunks, default counts, no-newline markers, content that looks like headers', () => {
    const multi = 'diff --git a/m.txt b/m.txt\nindex 1..2 100644\n--- a/m.txt\n+++ b/m.txt\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n@@ -10 +10,2 @@\n z\n+y\n\\ No newline at end of file\n';
    expect(inspectPatch(multi)).toBeNull();
    // a removed line whose text is "-- a/x" prints as "--- a/x", an added "++ b/.github/workflows/y" as "+++ b/.github/workflows/y": body lines, not headers
    const lookalike = 'diff --git a/n.txt b/n.txt\nindex 1..2 100644\n--- a/n.txt\n+++ b/n.txt\n@@ -1 +1 @@\n--- a/.github/workflows/ci.yml\n+++ b/.github/workflows/ci.yml\n';
    expect(inspectPatch(lookalike)).toBeNull();
    expect(inspectPatch(ok + 'diff --git a/second.txt b/second.txt\nindex 1..2 100644\n--- a/second.txt\n+++ b/second.txt\n@@ -1 +1 @@\n-1\n+2\n')).toBeNull();
  });

  it('accepts a pure rename and a mode change (no hunks), and refuses them when the path is bad', () => {
    expect(inspectPatch('diff --git a/old.txt b/new.txt\nsimilarity index 100%\nrename from old.txt\nrename to new.txt\n')).toBeNull();
    expect(inspectPatch('diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n')).toBeNull();
    expect(inspectPatch('diff --git a/old.txt b/.github/workflows/new.yml\nsimilarity index 100%\nrename from old.txt\nrename to .github/workflows/new.yml\n')).toBe('it touches .github/workflows/');
  });

  it('refuses binary changes: their blocks are not something the guard can verify', () => {
    expect(inspectPatch('diff --git a/i.png b/i.png\nnew file mode 100644\nindex 0..1\nGIT binary patch\nliteral 4\nLcmZQzU|?bB00H=z\n\n')).toBe('binary changes are not pushed');
    expect(inspectPatch('diff --git a/i.png b/i.png\nindex 1..2 100644\nBinary files a/i.png and b/i.png differ\n')).toBe('binary changes are not pushed');
  });

  it('refuses an empty patch and text before the first file', () => {
    expect(inspectPatch('')).toBe('the patch format is not supported');
    expect(inspectPatch('hello\n' + ok)).toBe('the patch format is not supported');
  });
});

describe('patch guard against real git output', () => {
  it('accepts what git diff really writes for awkward text changes (so the stricter guard does not refuse good patches)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-real-'));
    try {
      const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e.com', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: dir, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
      g('init', '-q', '.');
      const w = (f: string, c: string) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), c); };
      w('blank.txt', 'a\n\nb\n\n\nc\n');
      w('look.txt', '-- a/x\n++ b/y\ndiff --git a/z b/z\n@@ -1 +1 @@\nkeep\n');
      w('nonl.txt', 'one\ntwo');
      w('crlf.txt', 'a\r\nb\r\n');
      w('gone.txt', 'bye\n');
      w('old name.txt', 'rename me\nwith some lines\nso similarity is high\n');
      w('run.sh', '#!/bin/sh\necho hi\n');
      w('big.txt', Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n') + '\n');
      g('add', '-A'); g('commit', '-q', '-m', 'base');
      const base = g('rev-parse', 'HEAD').trim();
      w('blank.txt', 'a\n\nB\n\n\nc\n\nd\n');
      w('look.txt', '-- a/x changed\n+++ b/y\n--- a/.github/workflows/ci.yml\ndiff --git a/z b/z\n@@ -1 +1 @@\nkeep\n');
      w('nonl.txt', 'one\nTWO');
      w('crlf.txt', 'a\r\nB\r\n');
      rmSync(join(dir, 'gone.txt'));
      execFileSync('git', ['mv', 'old name.txt', 'new name.txt'], { cwd: dir, env });
      execFileSync('chmod', ['+x', join(dir, 'blank.txt')]);
      w('big.txt', Array.from({ length: 60 }, (_, i) => (i === 3 || i === 55 ? `LINE ${i}` : `line ${i}`)).join('\n') + '\n');
      w('added/new.txt', 'brand new\n'); w('added/empty.txt', '');
      g('add', '-A', '-N');
      const patch = g('diff', '--binary', '--no-color', '--no-ext-diff', '--no-textconv', base);
      expect(patch).toContain('rename from');
      expect(patch).toContain('\\ No newline at end of file');
      expect(inspectPatch(patch)).toBeNull();
      // and the same patch is exactly what git apply accepts on a clean checkout of the base
      const clean = mkdtempSync(join(tmpdir(), 'guard-real-clean-'));
      try {
        execFileSync('git', ['clone', '-q', dir, clean], { env });
        execFileSync('git', ['checkout', '-q', base], { cwd: clean, env });
        writeFileSync(join(clean, 'p.patch'), patch);
        execFileSync('git', ['apply', '--check', 'p.patch'], { cwd: clean, env });
      } finally { rmSync(clean, { recursive: true, force: true }); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('patch guard (headers of a git diff made in a hostile sandbox)', () => {
  const file = (path: string, extra = '') => `diff --git a/${path} b/${path}\n${extra}index 111..222 100644\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`;
  it('accepts an ordinary change, a new file and a name with a space', () => {
    expect(inspectPatch(file('src/a.ts'))).toBeNull();
    expect(inspectPatch('diff --git a/n.txt b/n.txt\nnew file mode 100644\nindex 000..222\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1 @@\n+x\n')).toBeNull();
    expect(inspectPatch('diff --git a/my file.txt b/my file.txt\nindex 1..2 100644\n--- a/my file.txt\t\n+++ b/my file.txt\t\n@@ -1 +1 @@\n-a\n+b\n')).toBeNull();
  });
  it.each([
    ['.github/workflows/ci.yml', 'it touches .github/workflows/'],
    ['.GITHUB/Workflows/ci.yml', 'it touches .github/workflows/'],
    ['.gitmodules', 'it touches .gitmodules'],
    ['sub/.gitmodules', 'it touches .gitmodules'],
    ['.git/hooks/pre-commit', 'it touches git internals or hooks'],
    ['.git/config', 'it touches git internals or hooks'],
    ['a/.GIT/x', 'it touches git internals or hooks'],
    ['../outside.txt', 'it uses an unsafe path'],
    ['a/../../b', 'it uses an unsafe path'],
  ])('refuses %s', (path, why) => {
    expect(inspectPatch(file(path))).toBe(why);
  });
  it('refuses a symlink, a submodule and a mode change to a symlink', () => {
    expect(inspectPatch('diff --git a/l b/l\nnew file mode 120000\nindex 000..222\n--- /dev/null\n+++ b/l\n@@ -0,0 +1 @@\n+/etc/passwd\n\\ No newline at end of file\n')).toBe('it adds a symlink');
    expect(inspectPatch('diff --git a/l b/l\nold mode 100644\nnew mode 120000\n')).toBe('it adds a symlink');
    expect(inspectPatch('diff --git a/m b/m\nnew file mode 160000\nindex 000..222\n')).toBe('it adds a submodule');
  });
  it('refuses a rename into a forbidden place and a header it cannot parse', () => {
    expect(inspectPatch('diff --git a/x b/.github/workflows/y.yml\nsimilarity index 100%\nrename from x\nrename to .github/workflows/y.yml\n')).toBe('it touches .github/workflows/');
    expect(inspectPatch('diff --git "a/q\\"x" "b/q\\"x"\nindex 1..2 100644\n')).toBe('the patch format is not supported');
    expect(inspectPatch('not a patch')).toBe('the patch format is not supported');
  });
  it('only reads headers: hunk content that looks like a header is ignored', () => {
    const body = 'diff --git a/a b/a\nindex 1..2 100644\n--- a/a\n+++ b/a\n@@ -1,2 +1,2 @@\n--- a/.github/workflows/x\n+++ b/.github/workflows/x\n new file mode 120000\n';
    expect(inspectPatch(body)).toBeNull();
  });
});

describe('publishBranch on a local bare repository', () => {
  let root: string;
  let bare: string;
  let work: string;
  let base: string;
  const gitHost = new HostGit({ allowLocalRepos: true });
  const input = (patch: string, over: Partial<Parameters<typeof publishBranch>[0]> = {}) => ({
    git: gitHost,
    repoUrl: bare,
    token: TOKEN as string | null,
    branch: 'forger/run-7',
    baseCommit: base,
    patch,
    truncated: false,
    runId: 'run-7',
    ...over,
  });
  const branches = () => git(bare, 'branch', '--list').trim();
  /** A real `git diff --binary` of a change made in a working copy, like the sandbox produces. */
  const diffOf = (change: (dir: string) => void) => {
    const dir = mkdtempSync(join(root, 'w-'));
    git(root, 'clone', '-q', bare, dir);
    change(dir);
    git(dir, 'add', '-A', '-N', '--', '.');
    return git(dir, 'diff', '--binary', '--no-color', base);
  };
  const put = (dir: string, f: string, c: string) => {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), c);
  };

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'forger-publish-spec-'));
    bare = join(root, 'remote.git');
    work = join(root, 'seed');
    git(root, 'init', '-q', '--bare', '-b', 'main', bare);
    git(root, 'clone', '-q', bare, work);
    put(work, 'a.txt', 'one\n');
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', 'init');
    git(work, 'push', '-q', 'origin', 'HEAD:main');
    base = git(work, 'rev-parse', 'HEAD').trim();
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('applies the patch on forger/<run-id>, commits as Forger and pushes: the commit is in the bare repo', async () => {
    const out = await publishBranch(input(diffOf((d) => put(d, 'a.txt', 'two\n'))));
    expect(out).toEqual({ pushed: true, notice: null });
    expect(branches()).toContain('forger/run-7');
    expect(git(bare, 'log', '--format=%an <%ae> %s', 'forger/run-7', '-1').trim()).toBe('Forger <forger@localhost> forger: run-7');
    expect(git(bare, 'show', 'forger/run-7:a.txt')).toBe('two\n');
    expect(git(bare, 'rev-parse', 'forger/run-7~1').trim()).toBe(base);
  });

  it('skips the push with the exact notice when there is no token', async () => {
    const out = await publishBranch(input(diffOf((d) => put(d, 'b.txt', 'x\n')), { token: null, branch: 'forger/run-8' }));
    expect(out).toEqual({ pushed: false, notice: NO_TOKEN_NOTICE });
    expect(NO_TOKEN_NOTICE).toBe('Not pushed: no repository token is set for this project.');
    expect(branches()).not.toContain('run-8');
  });

  it.each([
    ['a workflow file', (d: string) => put(d, '.github/workflows/ci.yml', 'on: push\n'), 'it touches .github/workflows/'],
    ['.gitmodules', (d: string) => put(d, '.gitmodules', '[submodule "x"]\n'), 'it touches .gitmodules'],
    ['a symlink', (d: string) => symlinkSync('/etc/passwd', join(d, 'link')), 'it adds a symlink'],
  ])('refuses %s and pushes nothing', async (_n, change, why) => {
    const out = await publishBranch(input(diffOf(change), { branch: 'forger/run-9' }));
    expect(out).toEqual({ pushed: false, notice: `Not pushed: the change was refused (${why}). The patch is available to download.` });
    expect(branches()).not.toContain('run-9');
  });

  it('refuses a truncated (over 2 MB) patch', async () => {
    const out = await publishBranch(input(diffOf((d) => put(d, 'c.txt', 'x\n')), { truncated: true, branch: 'forger/run-10' }));
    expect(out.notice).toBe('Not pushed: the patch is larger than 2 MB and was truncated. The truncated patch is available to download.');
    expect(branches()).not.toContain('run-10');
  });

  it('reports a patch that no longer applies without pushing', async () => {
    const stale = diffOf((d) => put(d, 'a.txt', 'three\n')).replace('-one', '-something else');
    const out = await publishBranch(input(stale, { branch: 'forger/run-11', baseCommit: undefined }));
    expect(out).toEqual({ pushed: false, notice: 'Not pushed: the patch no longer applies to the repository. The patch is available to download.' });
    expect(branches()).not.toContain('run-11');
  });

  it('a failing push is reported without echoing anything git said, and leaves no temp clone behind', async () => {
    const before = readdirSync(tmpdir()).filter((n) => n.startsWith('forger-publish-')).length;
    const leaky = new HostGit({ allowLocalRepos: true });
    vi.spyOn(leaky, 'push').mockRejectedValue(new Error(`fatal: unable to access 'https://x-access-token:${TOKEN}@github.com/o/r.git/': The requested URL returned error: 403`));
    const out = await publishBranch(input(diffOf((d) => put(d, 'd.txt', 'x\n')), { git: leaky, branch: 'forger/run-12' }));
    expect(out).toEqual({ pushed: false, notice: 'Not pushed: the push failed (authentication failed). The patch is available to download.' });
    expect(JSON.stringify(out)).not.toContain(TOKEN);
    expect(readdirSync(tmpdir()).filter((n) => n.startsWith('forger-publish-')).length).toBe(before);
  });
});
