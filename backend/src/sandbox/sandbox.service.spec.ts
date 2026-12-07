import { FakeRuntime } from './fake-runtime.js';
import { SandboxService } from './sandbox.service.js';
import { SandboxBusyError, SandboxPathError, type SandboxInput } from './sandbox.types.js';
import { toWorkspacePath } from './sandbox-session.js';
import { makeSandboxTools } from './sandbox-tools.js';

const input = (runId: string): SandboxInput => ({ runId, teamId: 't', projectId: 'p', repoUrl: 'github.com/a/b' });
const make = (rt: FakeRuntime, over: Partial<ConstructorParameters<typeof SandboxService>[2]> = {}) =>
  new SandboxService(rt, {} as never, { bin: 'fake', image: 'img', maxConcurrent: 2, lifetimeMs: 60_000, queueTimeoutMs: 200, ...over });

describe('SandboxService', () => {
  afterEach(() => vi.useRealTimers());

  it('limits concurrency: extra opens wait for a slot, then fail with a clear error', async () => {
    const svc = make(new FakeRuntime(), { maxConcurrent: 1 });
    const a = await svc.open(input('a'));
    const second = svc.open(input('b'));
    let got = false;
    void second.then(() => (got = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(got).toBe(false);
    await a.close();
    const b = await second;
    expect(b.runId).toBe('b');
    await expect(svc.open(input('c'))).rejects.toBeInstanceOf(SandboxBusyError);
    await b.close();
  });

  it('close() is idempotent and frees exactly one slot', async () => {
    const svc = make(new FakeRuntime(), { maxConcurrent: 1 });
    const a = await svc.open(input('a'));
    await a.close();
    await a.close();
    const b = await svc.open(input('b'));
    await expect(svc.open(input('c'))).rejects.toBeInstanceOf(SandboxBusyError);
    await b.close();
  });

  it('destroys a sandbox at its lifetime cap', async () => {
    const svc = make(new FakeRuntime(), { lifetimeMs: 30 });
    const s = await svc.open(input('a'));
    await new Promise((r) => setTimeout(r, 80));
    expect(s.phase).toBe('closed');
    await expect(s.readFile('x')).rejects.toThrow(/closed/);
  });

  it('rejects an unsafe run id', async () => {
    await expect(make(new FakeRuntime()).open(input('a b;rm'))).rejects.toThrow(/run id/);
  });

  it('sweeps only dead-owner sandboxes: never live owners, never unlabelled containers', async () => {
    const rt = new FakeRuntime();
    rt.containers.set('dead', { 'forger.sandbox': 'r', 'forger.sandbox.owner': 'x', 'forger.sandbox.pid': '4194000' });
    rt.containers.set('alive', { 'forger.sandbox': 'r', 'forger.sandbox.owner': 'y', 'forger.sandbox.pid': String(process.pid) });
    rt.containers.set('nolabel', {});
    const svc = make(rt);
    expect(await svc.sweepOrphans()).toBe(1);
    expect([...rt.containers.keys()].sort()).toEqual(['alive', 'nolabel']);
  });

  it('destroyAll removes only this process owner id', async () => {
    const rt = new FakeRuntime();
    const svc = make(rt);
    rt.containers.set('foreign', { 'forger.sandbox': 'r', 'forger.sandbox.owner': 'someone-else' });
    rt.containers.set('mine', { 'forger.sandbox': 'r', 'forger.sandbox.owner': svc.ownerId });
    await svc.destroyAll();
    expect([...rt.containers.keys()]).toEqual(['foreign']);
  });

  it('reports status as data, never throwing', async () => {
    const rt = new FakeRuntime();
    expect(await make(rt).status()).toEqual({ status: 'up', runtime: 'fake 1.0' });
    rt.imageOk = false;
    expect(await make(rt).status()).toMatchObject({ status: 'down', reason: 'image not pulled' });
    rt.version = () => Promise.reject(new Error('container runtime "kiri" not found'));
    expect(await make(rt).status()).toMatchObject({ status: 'down', runtime: 'fake', reason: 'runtime not found' });
  });
});

describe('path confinement (host half)', () => {
  it.each(['/etc/passwd', '../x', 'a/../../x', '/workspace/../etc', '/workspacex/a', 'a\0b', ''])('rejects %j', (p) => {
    expect(() => toWorkspacePath(p)).toThrow(SandboxPathError);
  });
  it('normalises relative and absolute in-workspace paths', () => {
    expect(toWorkspacePath('src/a.ts')).toBe('/workspace/src/a.ts');
    expect(toWorkspacePath('/workspace/src/./a.ts')).toBe('/workspace/src/a.ts');
    expect(toWorkspacePath('.')).toBe('/workspace');
  });
});

describe('makeSandboxTools', () => {
  it('returns errors as data and never throws', async () => {
    const rt = new FakeRuntime();
    const s = await make(rt).open(input('a')); // never prepared: not ready
    const tools = makeSandboxTools(s, {});
    const opts = { toolCallId: '1', messages: [] } as never;
    for (const [name, args] of [['read_file', { path: '../etc/passwd' }], ['list_files', {}], ['write_file', { path: '/etc/x', content: 'x' }], ['run_command', { command: 'ls' }]] as const) {
      const out = await (tools[name] as unknown as { execute: (a: unknown, o: unknown) => Promise<unknown> }).execute(args, opts);
      expect(out).toHaveProperty('error');
    }
    await s.close();
  });
});
