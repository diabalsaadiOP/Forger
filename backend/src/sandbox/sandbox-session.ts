import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import type { HostGit } from './host-git.js';
import {
  SandboxClosedError,
  SandboxError,
  SandboxPathError,
  type ContainerRuntime,
  type ContainerSpec,
  type ExecResult,
  type PrepareResult,
  type RunOptions,
  type RunResult,
  type SandboxInput,
  type SandboxPhase,
} from './sandbox.types.js';

const WORKSPACE = '/workspace';
export const OUTPUT_CAP = 16 * 1024;
const READ_CAP = 64 * 1024;
const DIFF_CAP = 256 * 1024;
const WRITE_CAP = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;
const INSTALL_TIMEOUT_MS = 600_000;
const TRUNC_MARK = '\n[output truncated]';
const MAX_LISTED = 500;

export interface SessionLimits {
  image: string;
  memory: string;
  cpus: string;
  pidsLimit: number;
  workspaceMb: number;
  tmpMb: number;
}

export const DEFAULT_LIMITS: Omit<SessionLimits, 'image'> = { memory: '2g', cpus: '2', pidsLimit: 256, workspaceMb: 512, tmpMb: 512 };

// Constant scripts: the model-chosen values only ever arrive as positional arguments ($1, $2), never interpolated.
// `guard`: resolve $1 inside the container (follows symlinks) and refuse anything that lands outside /workspace.
const guard = (flag: 'e' | 'm') =>
  `p=$(realpath -${flag} -- "$1") || { echo "no such path" >&2; exit 3; }; case "$p" in /workspace|/workspace/*) ;; *) echo "path escapes /workspace" >&2; exit 4;; esac;`;
const GIT = 'git -c core.hooksPath=/dev/null -c safe.directory=/workspace';

/** Host-side half of the path confinement: normalises to an absolute path under /workspace or throws. */
export function toWorkspacePath(p: unknown): string {
  if (typeof p !== 'string' || p.length === 0 || p.length > 500 || p.includes('\0')) throw new SandboxPathError('Invalid path.');
  if (p.split('/').includes('..')) throw new SandboxPathError('Paths must not contain "..".');
  const norm = posix.normalize(p.startsWith('/') ? p : `${WORKSPACE}/${p}`).replace(/(.)\/$/, '$1');
  if (norm !== WORKSPACE && !norm.startsWith(`${WORKSPACE}/`)) throw new SandboxPathError('Path is outside /workspace.');
  return norm;
}

/** One sandbox per run. Created by `SandboxService.open`; nothing exists in the runtime until `prepare()`. */
export class SandboxSession {
  phase: SandboxPhase = 'preparing';
  baseCommit: string | undefined;
  private containerId: string | undefined;
  private token: string | undefined;
  private chain: Promise<unknown> = Promise.resolve();
  private closing: Promise<void> | undefined;

  constructor(
    private readonly runtime: ContainerRuntime,
    private readonly git: HostGit,
    private readonly input: SandboxInput,
    private readonly limits: SessionLimits,
    private readonly owner: { id: string; pid: number },
    private readonly onClosed: () => void,
  ) {
    this.token = input.token;
  }

  get runId(): string {
    return this.input.runId;
  }

  private assertOpen(): void {
    if (this.phase === 'closed') throw new SandboxClosedError('The sandbox is closed.');
  }

  private assertReady(): string {
    this.assertOpen();
    if (this.phase !== 'ready' || !this.containerId) throw new SandboxError('The sandbox is not ready yet.');
    return this.containerId;
  }

  /** Container operations run one at a time: a timeout kill must never hit a neighbouring command. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private exec(argv: string[], o: { cwd?: string; timeoutMs?: number; maxOutputBytes?: number; signal?: AbortSignal } = {}): Promise<ExecResult> {
    return this.runtime.exec(this.containerId as string, argv, {
      timeoutMs: o.timeoutMs ?? 30_000,
      maxOutputBytes: o.maxOutputBytes ?? OUTPUT_CAP,
      cwd: o.cwd,
      signal: o.signal,
    });
  }

  async prepare(): Promise<PrepareResult> {
    this.assertOpen();
    let cloneDir: string | undefined;
    try {
      cloneDir = await mkdtemp(join(tmpdir(), 'forger-clone-'));
      // Host-side clone: the token lives only in this call's environment.
      await this.git.clone(this.input.repoUrl, cloneDir, { token: this.token, branch: this.input.branchBase });
      this.token = undefined;
      this.baseCommit = await this.git.headSha(cloneDir);
      this.assertOpen();

      const spec: ContainerSpec = {
        name: `forger-sbx-${this.input.runId.slice(0, 24)}-${randomUUID().slice(0, 8)}`,
        image: this.limits.image,
        labels: { 'forger.sandbox': this.input.runId, 'forger.sandbox.owner': this.owner.id, 'forger.sandbox.pid': String(this.owner.pid) },
        env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp', CI: '1' },
        memory: this.limits.memory,
        cpus: this.limits.cpus,
        pidsLimit: this.limits.pidsLimit,
        workspaceMb: this.limits.workspaceMb,
        tmpMb: this.limits.tmpMb,
      };
      const id = await this.runtime.create(spec);
      this.containerId = id;
      if (this.phase === 'closed') {
        // closed while the container was being created: close() had no id to remove yet.
        await this.runtime.remove(id).catch(() => undefined);
        throw new SandboxClosedError('The sandbox is closed.');
      }
      await this.runtime.copyIn(this.containerId, `${cloneDir}/.`, WORKSPACE);

      this.phase = 'installing';
      const install = await this.runInstall(cloneDir);
      this.assertOpen();

      // Phase 2: no network at all, and prove it.
      await this.runtime.disconnectNetworks(this.containerId);
      const nics = await this.exec(['sh', '-c', 'ls /sys/class/net']);
      if (nics.stdout.trim() !== 'lo') throw new SandboxError('The sandbox still has a network after detaching it.');
      this.phase = 'ready';
      return { baseCommit: this.baseCommit, install };
    } catch (e) {
      await this.close();
      throw e;
    } finally {
      if (cloneDir) await rm(cloneDir, { recursive: true, force: true });
    }
  }

  private async runInstall(cloneDir: string): Promise<PrepareResult['install']> {
    let argv: string[] | null = null;
    let label = '';
    if (this.input.installCommand) {
      label = this.input.installCommand;
      argv = ['sh', '-c', this.input.installCommand];
    } else {
      const has = async (f: string) => (await lstat(join(cloneDir, f)).catch(() => null))?.isFile() === true;
      if (await has('package-lock.json')) [label, argv] = ['npm ci', ['npm', 'ci']];
      else if (await has('pnpm-lock.yaml')) [label, argv] = ['corepack pnpm install --frozen-lockfile', ['corepack', 'pnpm', 'install', '--frozen-lockfile']];
      else if (await has('yarn.lock')) [label, argv] = ['corepack yarn install --frozen-lockfile', ['corepack', 'yarn', 'install', '--frozen-lockfile']];
    }
    if (!argv) return null;
    // shortcut: dependency lifecycle scripts run during install (with network, no secrets in the container); add --ignore-scripts as a setting if that becomes a concern.
    const res = await this.exec(['env', 'COREPACK_ENABLE_DOWNLOAD_PROMPT=0', ...argv], { timeoutMs: INSTALL_TIMEOUT_MS, cwd: WORKSPACE });
    return { command: label, ...this.shape(res) };
  }

  private shape(r: ExecResult): RunResult {
    return r.truncated ? { ...r, stdout: r.stdout + TRUNC_MARK, stderr: r.stderr ? r.stderr + TRUNC_MARK : r.stderr } : r;
  }

  /** Runs a guarded script; exit 3/4/5 become path errors. Returns stdout. */
  private async guarded(script: string, args: string[], cap = OUTPUT_CAP): Promise<ExecResult> {
    const r = await this.serial(() => this.exec(['sh', '-c', script, 'sh', ...args], { maxOutputBytes: cap }));
    if (r.timedOut) throw new SandboxError('The operation timed out.');
    if (r.exitCode === 3) throw new SandboxPathError('No such file or directory.');
    if (r.exitCode === 4) throw new SandboxPathError('Path resolves outside /workspace.');
    if (r.exitCode === 5) throw new SandboxPathError('Wrong kind of path (file vs directory).');
    return r;
  }

  async readFile(path: string): Promise<{ content: string; truncated: boolean }> {
    this.assertReady();
    const p = toWorkspacePath(path);
    const r = await this.guarded(`${guard('e')} [ -f "$p" ] || exit 5; cat -- "$p"`, [p], READ_CAP);
    if (r.exitCode !== 0) throw new SandboxError('Could not read the file.');
    return { content: r.stdout, truncated: r.truncated };
  }

  async listFiles(dir = '.'): Promise<string[]> {
    this.assertReady();
    const p = toWorkspacePath(dir);
    const r = await this.guarded(
      `${guard('e')} [ -d "$p" ] || exit 5; cd "$p" && find -P . -maxdepth 3 \\( -name .git -o -name node_modules \\) -prune -o -print | head -n ${MAX_LISTED}`,
      [p],
    );
    return r.stdout.split('\n').filter(Boolean);
  }

  async search(pattern: string, dir = '.'): Promise<string> {
    this.assertReady();
    if (typeof pattern !== 'string' || pattern.length === 0 || pattern.length > 200 || pattern.includes('\0')) throw new SandboxError('Invalid search pattern.');
    const p = toWorkspacePath(dir);
    const r = await this.guarded(
      `${guard('e')} grep -rIn -E --exclude-dir=.git --exclude-dir=node_modules -m 20 -e "$2" -- "$p" 2>&1 | head -n 200`,
      [p, pattern],
    );
    return r.truncated ? r.stdout + TRUNC_MARK : r.stdout;
  }

  async writeFile(path: string, content: string): Promise<{ bytes: number }> {
    const id = this.assertReady();
    const p = toWorkspacePath(path);
    if (typeof content !== 'string') throw new SandboxError('Content must be text.');
    const bytes = Buffer.byteLength(content);
    if (bytes > WRITE_CAP) throw new SandboxError('File is too large (limit 1 MB).');
    const stage = await mkdtemp(join(tmpdir(), 'forger-write-'));
    const inTmp = `/tmp/w-${randomUUID()}`;
    try {
      await writeFile(join(stage, 'c'), content);
      await this.serial(() => this.runtime.copyIn(id, join(stage, 'c'), inTmp));
      const r = await this.guarded(
        `${guard('m')} mkdir -p -- "$(dirname -- "$p")" && cat -- "$2" > "$p"; rc=$?; rm -f -- "$2"; exit $rc`,
        [p, inTmp],
      );
      if (r.exitCode !== 0) throw new SandboxError('Could not write the file.');
      return { bytes };
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }

  async run(command: string, opts: RunOptions = {}): Promise<RunResult> {
    this.assertReady();
    if (typeof command !== 'string' || command.length === 0 || command.length > 10_000 || command.includes('\0')) throw new SandboxError('Invalid command.');
    const timeoutMs = Math.min(Math.max(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1_000), MAX_TIMEOUT_MS);
    let cwd = WORKSPACE;
    if (opts.cwd) {
      const r = await this.guarded(`${guard('e')} [ -d "$p" ] || exit 5; printf %s "$p"`, [toWorkspacePath(opts.cwd)]);
      cwd = r.stdout;
    }
    const res = await this.serial(() => this.exec(['sh', '-c', command], { cwd, timeoutMs, signal: opts.signal }));
    const out: RunResult = this.shape(res);
    if (res.timedOut) {
      // The killer needs a free process slot; if even a trivial command cannot start, the sandbox is beyond saving: destroy it.
      const alive = await this.exec(['true'], { timeoutMs: 5_000 }).then((r) => r.exitCode === 0 && !r.timedOut, () => false);
      if (!alive) {
        await this.close();
        return { ...out, destroyed: true, stderr: `${out.stderr}\n[sandbox destroyed: a runaway process could not be stopped]` };
      }
    }
    return out;
  }

  /** The real `git diff` of the workspace against the base commit (new files included). Bounded; `truncated` says so. */
  async diff(): Promise<{ diff: string; truncated: boolean }> {
    this.assertReady();
    const r = await this.serial(() =>
      this.exec(['sh', '-c', `cd /workspace && ${GIT} add -A -N -- . && ${GIT} diff --binary --no-color --no-ext-diff --no-textconv "$1"`, 'sh', this.baseCommit as string], {
        maxOutputBytes: DIFF_CAP,
        cwd: WORKSPACE,
      }),
    );
    if (r.exitCode !== 0 && !r.truncated) throw new SandboxError('Could not compute the diff.');
    return { diff: r.stdout, truncated: r.truncated };
  }

  async changedFiles(): Promise<string[]> {
    this.assertReady();
    const r = await this.serial(() =>
      this.exec(['sh', '-c', `cd /workspace && ${GIT} add -A -N -- . && ${GIT} diff --name-only -z --no-renames "$1"`, 'sh', this.baseCommit as string], {
        maxOutputBytes: OUTPUT_CAP * 4,
        cwd: WORKSPACE,
      }),
    );
    if (r.exitCode !== 0) throw new SandboxError('Could not list changed files.');
    return r.stdout.split('\0').filter(Boolean).slice(0, MAX_LISTED);
  }

  /** Idempotent. Removes the container (by id) and frees the slot. */
  close(): Promise<void> {
    this.closing ??= (async () => {
      this.phase = 'closed';
      this.token = undefined;
      try {
        if (this.containerId) await this.runtime.remove(this.containerId);
      } catch {
        // shortcut: a failed remove is left to the bootstrap/destroy sweep (label-matched), not retried here.
      } finally {
        this.onClosed();
      }
    })();
    return this.closing;
  }
}
