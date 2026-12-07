import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HostGit } from './host-git.js';

const TOKEN = 'ghp_FAKEtokenForTests1234567890abcdef';
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: tmpdir() } }).trim();

describe('HostGit (local repositories)', () => {
  let root: string;
  let bare: string;
  const author = { name: 'Forger', email: 'forger@example.com' };
  const host = new HostGit({ allowLocalRepos: true });

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'forger-hostgit-'));
    bare = join(root, 'remote.git');
    const seed = join(root, 'seed');
    git(root, 'init', '--bare', '-b', 'main', bare);
    git(root, 'init', '-b', 'main', seed);
    writeFileSync(join(seed, 'a.txt'), 'one\n');
    git(seed, 'add', '-A');
    git(seed, '-c', 'user.name=s', '-c', 'user.email=s@e.com', 'commit', '-m', 'seed');
    git(seed, 'push', bare, 'main');
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('clones, commits and pushes to a local bare repo without leaking the token', async () => {
    const dir = join(root, 'work');
    await host.clone(bare, dir, { branch: 'main' });
    expect(readdirSync(dir)).toContain('a.txt');
    writeFileSync(join(dir, 'b.txt'), 'two\n');
    const sha = await host.commitAll(dir, 'add b', author);
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(await host.commitAll(dir, 'nothing', author)).toBeNull();
    await host.push(dir, 'forger/run-1', { token: TOKEN, remote: bare });
    expect(git(bare, 'rev-parse', 'refs/heads/forger/run-1')).toBe(sha);
    expect(readFileSync(join(dir, '.git', 'config'), 'utf8')).not.toContain(TOKEN);
  });

  it('refuses a token that would appear in argv, without echoing it', async () => {
    const dir = join(root, 'work');
    const err = await host.push(dir, 'forger/x', { token: TOKEN, remote: `https://u:${TOKEN}@github.com/a/b.git` }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain(TOKEN);
  });

  it('applies a patch and refuses one that touches .git', async () => {
    const dir = join(root, 'patched');
    await host.clone(bare, dir);
    await host.applyPatch(dir, 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-one\n+uno\n');
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('uno\n');
    const evil = 'diff --git a/.git/hooks/post-commit b/.git/hooks/post-commit\nnew file mode 100755\n--- /dev/null\n+++ b/.git/hooks/post-commit\n@@ -0,0 +1 @@\n+touch /tmp/pwned\n';
    await expect(host.applyPatch(dir, evil)).rejects.toThrow();
  });

  it('rejects local repos and bad branches unless configured', async () => {
    await expect(new HostGit().clone(bare, join(root, 'nope'))).rejects.toThrow();
    await expect(host.push(join(root, 'work'), '--delete', { remote: bare })).rejects.toThrow(/Branch name/);
    await expect(host.clone(bare, join(root, 'nope2'), { branch: '-x' })).rejects.toThrow(/Branch name/);
  });
});
