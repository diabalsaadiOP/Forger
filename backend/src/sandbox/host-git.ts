import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertPublicHost, normalizeRepoUrl } from './repo-url.js';
import { SandboxError } from './sandbox.types.js';

const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const SAFE_REMOTE_NAME = /^[A-Za-z0-9_-]{1,40}$/;
// No hooks, no recursion, no redirects, no credential prompt, nothing from the user's or system git config.
const HARDEN = ['-c', 'core.hooksPath=/dev/null', '-c', 'http.followRedirects=false', '-c', 'protocol.version=2', '-c', 'submodule.recurse=false'];

export interface GitAuthor {
  name: string;
  email: string;
}

/** Git on the HOST: argv arrays through `execFile`, a scrubbed environment, the token only in environment variables. */
export class HostGit {
  constructor(private readonly opts: { allowLocalRepos?: boolean } = {}) {}

  private env(token: string | undefined, host: string | null): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: tmpdir(),
      LANG: 'C',
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_ALLOW_PROTOCOL: this.opts.allowLocalRepos ? 'https:file' : 'https',
    };
    if (token && host) {
      const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
      env.GIT_CONFIG_COUNT = '1';
      // Scoped to the one host so a redirect elsewhere never receives it.
      env.GIT_CONFIG_KEY_0 = `http.https://${host}/.extraheader`;
      env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${basic}`;
    }
    return env;
  }

  private scrub(text: string, token?: string): string {
    if (!token) return text;
    const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
    return text.split(token).join('***').split(basic).join('***');
  }

  private git(args: string[], o: { cwd?: string; token?: string; host?: string | null; timeoutMs?: number } = {}): Promise<string> {
    const { token } = o;
    if (token && args.some((a) => a.includes(token) || a.includes(Buffer.from(`x-access-token:${token}`).toString('base64')))) {
      return Promise.reject(new SandboxError('Refusing to run git: the token would appear in its arguments.'));
    }
    return new Promise((resolve, reject) => {
      execFile('git', args, { cwd: o.cwd, env: this.env(token, o.host ?? null), timeout: o.timeoutMs ?? 120_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) {
          const detail = this.scrub(String(stderr || err.message), token).trim().slice(0, 400);
          return reject(new SandboxError(`git ${args.find((a) => !a.startsWith('-') && !a.includes('=')) ?? ''} failed: ${detail}`));
        }
        resolve(String(stdout));
      });
    });
  }

  async clone(url: string, destDir: string, o: { token?: string; branch?: string } = {}): Promise<void> {
    const target = normalizeRepoUrl(url, { allowLocal: this.opts.allowLocalRepos });
    if (target.host) await assertPublicHost(target.host);
    const args = [...HARDEN, 'clone', '--depth', '50', '--no-recurse-submodules', '--single-branch'];
    if (o.branch) {
      if (!BRANCH_RE.test(o.branch) || o.branch.includes('..')) throw new SandboxError('Branch name is not valid.');
      args.push('--branch', o.branch);
    }
    args.push('--', target.url, destDir);
    await this.git(args, { token: o.token, host: target.host });
  }

  /** A new repository on `main` (no hooks, nothing from the user's git config). */
  async init(dir: string, branch = 'main'): Promise<void> {
    if (!BRANCH_RE.test(branch)) throw new SandboxError('Branch name is not valid.');
    await this.git([...HARDEN, 'init', '-q', '-b', branch], { cwd: dir });
  }

  /** Stages everything and commits. Returns the new commit sha, or null when there was nothing to commit. */
  async commitAll(dir: string, message: string, author: GitAuthor): Promise<string | null> {
    await this.git([...HARDEN, 'add', '-A'], { cwd: dir });
    const status = await this.git([...HARDEN, 'status', '--porcelain'], { cwd: dir });
    if (!status.trim()) return null;
    await this.git(
      [...HARDEN, '-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`, '-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', message],
      { cwd: dir },
    );
    return (await this.git(['rev-parse', 'HEAD'], { cwd: dir })).trim();
  }

  /** Pushes HEAD to `refs/heads/<branch>`. `remote` is a remote name (default `origin`) or, in tests, a local path. */
  async push(dir: string, branch: string, o: { token?: string; remote?: string } = {}): Promise<void> {
    if (!BRANCH_RE.test(branch) || branch.includes('..')) throw new SandboxError('Branch name is not valid.');
    const remote = o.remote ?? 'origin';
    if (o.token && remote.includes(o.token)) throw new SandboxError('Refusing to run git: the token would appear in its arguments.');
    let host: string | null = null;
    if (!SAFE_REMOTE_NAME.test(remote)) {
      host = normalizeRepoUrl(remote, { allowLocal: this.opts.allowLocalRepos }).host;
    } else {
      const origin = (await this.git(['remote', 'get-url', remote], { cwd: dir })).trim();
      host = normalizeRepoUrl(origin, { allowLocal: this.opts.allowLocalRepos }).host;
    }
    await this.git([...HARDEN, 'push', '--no-verify', remote, `HEAD:refs/heads/${branch}`], { cwd: dir, token: o.token, host });
  }

  /** Applies a patch produced inside the sandbox (`git diff --binary`). `git apply` refuses paths outside the tree and under `.git`. */
  async applyPatch(dir: string, patch: string): Promise<void> {
    const tmp = await mkdtemp(join(tmpdir(), 'forger-patch-'));
    try {
      const file = join(tmp, 'change.patch');
      await writeFile(file, patch, { mode: 0o600 });
      await this.git([...HARDEN, 'apply', '--check', '--whitespace=nowarn', '--', file], { cwd: dir });
      await this.git([...HARDEN, 'apply', '--whitespace=nowarn', '--', file], { cwd: dir });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }

  /** Creates and switches to a new local branch (at `startPoint` when given). */
  async createBranch(dir: string, branch: string, startPoint?: string): Promise<void> {
    if (!BRANCH_RE.test(branch) || branch.includes('..')) throw new SandboxError('Branch name is not valid.');
    if (startPoint !== undefined && !/^[0-9a-f]{7,64}$/.test(startPoint)) throw new SandboxError('Start point is not valid.');
    await this.git([...HARDEN, 'checkout', '-q', '-b', branch, ...(startPoint ? [startPoint] : [])], { cwd: dir });
  }

  /**
   * Brings a local project folder up to `branch` (which must already exist in it) with a fast-forward only, so the files appear in the
   * folder. Refuses, and changes nothing, when the folder has uncommitted work, is on no branch, or has moved on from the branch's base.
   * Returns why it did not, or null when it did.
   */
  async fastForward(dir: string, branch: string): Promise<string | null> {
    if (!BRANCH_RE.test(branch) || branch.includes('..')) throw new SandboxError('Branch name is not valid.');
    const current = (await this.git(['branch', '--show-current'], { cwd: dir })).trim();
    if (!current) return 'the folder is not on a branch';
    if (current === branch) return null;
    if ((await this.git(['status', '--porcelain'], { cwd: dir })).trim()) return `the folder has uncommitted changes on ${current}`;
    try {
      await this.git([...HARDEN, 'merge', '--ff-only', '--no-edit', `refs/heads/${branch}`], { cwd: dir });
      return null;
    } catch {
      return `${current} has changes the new branch does not contain`;
    }
  }

  /** True when the folder is a git repository with nothing uncommitted (a live edit starts only then, so it never mixes with the user's own work). */
  async isCleanRepo(dir: string): Promise<boolean> {
    try {
      return (await this.git(['status', '--porcelain'], { cwd: dir })).trim() === '';
    } catch {
      return false; // not a repository
    }
  }

  /** Commits exactly these paths (the folder was clean, so nothing else can be in the commit). Returns the new commit, or null when nothing changed. */
  async commitPaths(dir: string, paths: string[], message: string, author: GitAuthor): Promise<string | null> {
    if (!paths.length || paths.some((p) => p.startsWith('-') || p.includes('\0'))) throw new SandboxError('The paths are not valid.');
    await this.git([...HARDEN, 'add', '--', ...paths], { cwd: dir });
    if (!(await this.git(['diff', '--cached', '--name-only'], { cwd: dir })).trim()) return null;
    await this.git([...HARDEN, '-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`, '-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', message.slice(0, 200)], { cwd: dir });
    return this.headSha(dir);
  }

  /** Undoes a commit with a new commit, only while it is still the latest one and the folder is clean: it never rewrites history or touches other work. */
  async revertHead(dir: string, sha: string, author: GitAuthor): Promise<string> {
    if (!/^[0-9a-f]{7,64}$/.test(sha)) throw new SandboxError('The commit is not valid.');
    if ((await this.headSha(dir)) !== sha) throw new SandboxError('The folder has moved on since this change, so it cannot be undone automatically.');
    if (!(await this.isCleanRepo(dir))) throw new SandboxError('The folder has uncommitted changes. Commit or stash them first.');
    await this.git([...HARDEN, '-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`, '-c', 'commit.gpgsign=false', 'revert', '--no-edit', sha], { cwd: dir });
    return this.headSha(dir);
  }

  async headSha(dir: string): Promise<string> {
    return (await this.git(['rev-parse', 'HEAD'], { cwd: dir })).trim();
  }
}
