import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HostGit } from '../sandbox/host-git.js';
import { publishBranch } from './publish.js';

const sh = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
const patch = 'diff --git a/hello.txt b/hello.txt\nnew file mode 100644\n--- /dev/null\n+++ b/hello.txt\n@@ -0,0 +1 @@\n+hello from a run\n';

describe('publishBranch into a local project folder', () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'forger-local-publish-'));
    sh(folder, 'init', '-q', '-b', 'main');
    writeFileSync(join(folder, 'README.md'), '# demo\n');
    sh(folder, 'add', '-A');
    sh(folder, 'commit', '-q', '-m', 'Initial commit');
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  const run = (branch = 'forger/run-7') => publishBranch({ git: new HostGit({ allowLocalRepos: true }), repoUrl: folder, local: true, token: null, branch, patch, truncated: false, runId: branch.split('/')[1]! });

  it('creates forger/<run> in the folder without a token and brings the folder up to it, so the files are really there', async () => {
    const outcome = await run();
    expect(outcome).toMatchObject({ pushed: true, local: true });
    expect(outcome.notice).toContain('forger/run-7');
    expect(outcome.notice).toContain(folder);
    expect(outcome.notice).toContain('Its files are now in the folder');
    expect(sh(folder, 'show', 'forger/run-7:hello.txt')).toBe('hello from a run');
    expect(sh(folder, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(readFileSync(join(folder, 'hello.txt'), 'utf8')).toBe('hello from a run\n'); // the file is on disk, on main
    expect(sh(folder, 'status', '--porcelain')).toBe('');
  });

  it('leaves the folder alone when it has uncommitted work, and says so; the branch is still created', async () => {
    writeFileSync(join(folder, 'README.md'), '# my unsaved edit\n');
    const outcome = await run();
    expect(outcome).toMatchObject({ pushed: true, local: true });
    expect(outcome.notice).toContain('The folder was not changed (the folder has uncommitted changes on main)');
    expect(sh(folder, 'show', 'forger/run-7:hello.txt')).toBe('hello from a run');
    expect(existsSync(join(folder, 'hello.txt'))).toBe(false);
    expect(readFileSync(join(folder, 'README.md'), 'utf8')).toBe('# my unsaved edit\n'); // the user's edit is untouched
  });

  it('leaves the folder alone when it has moved on since the run started (a fast-forward is impossible)', async () => {
    const base = sh(folder, 'rev-parse', 'HEAD');
    writeFileSync(join(folder, 'other.txt'), 'later\n');
    sh(folder, 'add', '-A');
    sh(folder, 'commit', '-q', '-m', 'work after the run started');
    const outcome = await publishBranch({ git: new HostGit({ allowLocalRepos: true }), repoUrl: folder, local: true, token: null, branch: 'forger/run-11', baseCommit: base, patch, truncated: false, runId: 'run-11' });
    expect(outcome.notice).toContain('The folder was not changed');
    expect(existsSync(join(folder, 'hello.txt'))).toBe(false);
    expect(sh(folder, 'log', '-1', '--format=%s')).toBe('work after the run started');
  });

  it('still refuses the dangerous patches (a workflow file, a path inside .git) and still needs a token for GitHub', async () => {
    const git = new HostGit({ allowLocalRepos: true });
    const workflow = 'diff --git a/.github/workflows/x.yml b/.github/workflows/x.yml\nnew file mode 100644\n--- /dev/null\n+++ b/.github/workflows/x.yml\n@@ -0,0 +1 @@\n+on: push\n';
    expect(await publishBranch({ git, repoUrl: folder, local: true, token: null, branch: 'forger/run-8', patch: workflow, truncated: false, runId: 'run-8' })).toMatchObject({ pushed: false });
    expect(sh(folder, 'branch', '--list', 'forger/run-8')).toBe('');
    const noToken = await publishBranch({ git, repoUrl: folder, token: null, branch: 'forger/run-9', patch, truncated: false, runId: 'run-9' });
    expect(noToken).toMatchObject({ pushed: false });
    expect(noToken.notice).toContain('no repository token');
  });

  it('a patch that no longer applies creates no branch', async () => {
    const bad = 'diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-something else entirely\n+changed\n';
    const out = await publishBranch({ git: new HostGit({ allowLocalRepos: true }), repoUrl: folder, local: true, token: null, branch: 'forger/run-10', patch: bad, truncated: false, runId: 'run-10' });
    expect(out).toMatchObject({ pushed: false });
    expect(sh(folder, 'branch', '--list', 'forger/run-10')).toBe('');
  });
});
