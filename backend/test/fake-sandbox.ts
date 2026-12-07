import { SandboxBusyError, SandboxError } from '../src/sandbox/sandbox.types.js';
import { toWorkspacePath } from '../src/sandbox/sandbox-session.js';

// A scripted stand-in for SandboxService / SandboxSession: an in-memory workspace, no container, no network.
// It keeps the contract that matters to the pipeline: tools see the workspace, diff() is the real change, close() is counted.

export type RunReply = { exitCode: number; stdout?: string; stderr?: string; timedOut?: boolean };
export type FakeMode = 'ok' | 'down' | 'busy' | 'clone-fail' | 'url-bad' | 'install-fail' | 'prepare-fail';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const WS = '/workspace/';
const rel = (p: string) => toWorkspacePath(p).slice(WS.length);

/** A whole-file unified diff, the shape `git diff` gives for an added, modified or deleted file. */
export function fileDiff(path: string, oldText: string | undefined, newText: string): string {
  const lines = (t: string) => (t === '' ? [] : t.replace(/\n$/, '').split('\n'));
  const o = oldText === undefined ? [] : lines(oldText);
  const n = lines(newText);
  const head = oldText === undefined ? `diff --git a/${path} b/${path}\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/${path}\n` : `diff --git a/${path} b/${path}\nindex 1111111..2222222 100644\n--- a/${path}\n+++ b/${path}\n`;
  return `${head}@@ -${o.length ? 1 : 0},${o.length} +${n.length ? 1 : 0},${n.length} @@\n${o.map((l) => `-${l}`).join('\n')}${o.length ? '\n' : ''}${n.map((l) => `+${l}`).join('\n')}${n.length ? '\n' : ''}`;
}

export class FakeSession {
  phase: 'preparing' | 'installing' | 'ready' | 'closed' = 'preparing';
  baseCommit = 'a'.repeat(40);
  closeCalls = 0;
  commands: string[] = [];
  /** Set to replace what diff() returns (a symlink, a workflow file, an oversize patch). */
  diffOverride: { diff: string; truncated: boolean } | undefined;
  work: Map<string, string>;

  constructor(
    readonly runId: string,
    private readonly base: Record<string, string>,
    private readonly svc: FakeSandboxService,
  ) {
    this.work = new Map(Object.entries(base));
  }

  async prepare(opts: { install?: boolean } = {}) {
    this.svc.prepares.push({ runId: this.runId, install: opts.install !== false });
    if (this.svc.mode === 'clone-fail' || this.svc.mode === 'url-bad' || this.svc.mode === 'prepare-fail') {
      this.phase = 'closed';
      throw new SandboxError(this.svc.mode === 'clone-fail' ? 'git clone failed: not found' : this.svc.mode === 'url-bad' ? 'Repository host is not allowed.' : 'create failed: no image');
    }
    await sleep(this.svc.prepareMs);
    if (opts.install !== false) {
      this.phase = 'installing';
      await this.svc.installDelay();
    }
    this.phase = 'ready';
    const failed = this.svc.mode === 'install-fail' && opts.install !== false;
    return { baseCommit: this.baseCommit, install: opts.install === false ? null : { command: 'npm ci', exitCode: failed ? 1 : 0, stdout: '', stderr: failed ? 'ERESOLVE' : '', truncated: false, timedOut: false } };
  }

  private open() {
    if (this.phase === 'closed') throw new SandboxError('The sandbox is closed.');
  }

  async readFile(path: string) {
    this.open();
    const c = this.work.get(rel(path));
    if (c === undefined) throw new SandboxError('No such file or directory.');
    return { content: c, truncated: false };
  }
  async listFiles(dir = '.') {
    this.open();
    const prefix = dir === '.' ? '' : `${rel(dir)}/`;
    return [...this.work.keys()].filter((k) => k.startsWith(prefix)).map((k) => `./${k}`);
  }
  async search(pattern: string) {
    this.open();
    return [...this.work].filter(([, c]) => c.includes(pattern)).map(([k]) => `${k}:1:${pattern}`).join('\n');
  }
  async writeFile(path: string, content: string) {
    this.open();
    this.work.set(rel(path), content);
    return { bytes: Buffer.byteLength(content) };
  }
  async run(command: string, opts: { signal?: AbortSignal } = {}) {
    this.open();
    this.commands.push(command);
    const hold = this.svc.hold;
    if (hold) {
      this.svc.holding = true;
      await new Promise<void>((resolve, reject) => {
        opts.signal?.addEventListener('abort', () => {
          this.svc.runAborted = true;
          reject(new SandboxError('aborted'));
        });
        void hold.then(resolve);
      });
    }
    const r = this.svc.runHandler(command, this);
    return { exitCode: r.exitCode, stdout: r.stdout ?? '', stderr: r.stderr ?? '', truncated: false, timedOut: r.timedOut ?? false };
  }
  private changes() {
    const out: { path: string; oldText: string | undefined; newText: string }[] = [];
    for (const [path, newText] of this.work) if (this.base[path] !== newText) out.push({ path, oldText: this.base[path], newText });
    return out;
  }
  async numstat() {
    this.open();
    return this.changes().map((c) => {
      const d = fileDiff(c.path, c.oldText, c.newText).split('\n');
      return { path: c.path, added: d.filter((l) => l.startsWith('+') && !l.startsWith('+++')).length, removed: d.filter((l) => l.startsWith('-') && !l.startsWith('---')).length };
    });
  }
  async changedFiles() {
    return (await this.numstat()).map((f) => f.path);
  }
  async diff(o: { maxBytes?: number } = {}) {
    this.open();
    if (this.diffOverride) return this.diffOverride;
    const all = this.changes().map((c) => fileDiff(c.path, c.oldText, c.newText)).join('');
    const cap = o.maxBytes ?? 256 * 1024;
    return all.length > cap ? { diff: all.slice(0, cap), truncated: true } : { diff: all, truncated: false };
  }
  async close() {
    this.closeCalls++;
    this.phase = 'closed';
    this.svc.live.delete(this);
  }
}

export class FakeSandboxService {
  mode: FakeMode = 'down';
  base: Record<string, string> = {};
  sessions: FakeSession[] = [];
  live = new Set<FakeSession>();
  opens: { runId: string; token?: string; repoUrl: string }[] = [];
  prepares: { runId: string; install: boolean }[] = [];
  sweeps = 0;
  hold: Promise<void> | undefined;
  holding = false;
  runAborted = false;
  runHandler: (command: string, s: FakeSession) => RunReply = () => ({ exitCode: 0 });
  /** Called when a session is about to be handed out (the tests use it to tweak the workspace of the session). */
  onSession: ((s: FakeSession) => void) | undefined;
  /** Slows the install phase so a progress notice can be observed. */
  installMs = 0;
  prepareMs = 0;

  installDelay = () => sleep(this.installMs);

  reset(mode: FakeMode = 'ok') {
    this.mode = mode;
    this.sessions = [];
    this.live.clear();
    this.opens = [];
    this.prepares = [];
    this.sweeps = 0;
    this.hold = undefined;
    this.holding = false;
    this.runAborted = false;
    this.runHandler = () => ({ exitCode: 0 });
    this.onSession = undefined;
    this.installMs = 0;
    this.prepareMs = 0;
  }

  async status() {
    return this.mode === 'down' ? { status: 'down' as const, runtime: 'fake', reason: 'runtime not found' } : { status: 'up' as const, runtime: 'fake 1.0' };
  }
  async open(input: { runId: string; token?: string; repoUrl: string }) {
    this.opens.push({ runId: input.runId, repoUrl: input.repoUrl, ...(input.token ? { token: input.token } : {}) });
    if (this.mode === 'busy') throw new SandboxBusyError('All sandboxes are busy; try again shortly.');
    const s = new FakeSession(input.runId, this.base, this);
    this.sessions.push(s);
    this.live.add(s);
    this.onSession?.(s);
    return s;
  }
  async sweepOrphans() {
    this.sweeps++;
    return 0;
  }
}
