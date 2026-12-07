import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { FakeRuntime } from './fake-runtime.js';
import { HostGit } from './host-git.js';
import { SandboxService } from './sandbox.service.js';

// Install detection and prepare options, on a fake runtime and a local git fixture (no container).
const sh = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, env: { PATH: process.env.PATH, HOME: tmpdir() } });

describe('SandboxSession prepare and diff options', () => {
  let root: string;
  const repo = (name: string, files: Record<string, string>) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    for (const [f, c] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), c);
    }
    sh(root, 'init', '-q', '-b', 'main', dir);
    sh(dir, 'add', '-A');
    sh(dir, '-c', 'user.name=t', '-c', 'user.email=t@e.com', 'commit', '-q', '-m', 'init');
    return dir;
  };
  const open = (rt: FakeRuntime, dir: string) =>
    new SandboxService(rt, new HostGit({ allowLocalRepos: true }), { bin: 'fake', image: 'img', maxConcurrent: 2, lifetimeMs: 60_000 }).open({ runId: 'r1', teamId: 't', projectId: 'p', repoUrl: dir });
  const installs = (rt: FakeRuntime) => rt.execs.map((a, i) => ({ argv: a, cwd: rt.execOpts[i]!.cwd })).filter((e) => e.argv.includes('npm'));

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'forger-session-spec-'));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('installs in the root and in one level of subdirectories, each in its own directory', async () => {
    const rt = new FakeRuntime();
    const s = await open(rt, repo('mono', { 'frontend/package-lock.json': '{}', 'backend/package-lock.json': '{}', 'docs/readme.md': 'x' }));
    const prep = await s.prepare();
    expect(installs(rt)).toEqual([
      { argv: ['env', 'COREPACK_ENABLE_DOWNLOAD_PROMPT=0', 'npm', 'ci'], cwd: '/workspace/backend' },
      { argv: ['env', 'COREPACK_ENABLE_DOWNLOAD_PROMPT=0', 'npm', 'ci'], cwd: '/workspace/frontend' },
    ]);
    expect(prep.install?.command).toBe('npm ci (in backend/) ; npm ci (in frontend/)');
    await s.close();
  });

  it('runs at most 3 install commands and ignores hidden and nested directories', async () => {
    const rt = new FakeRuntime();
    const lock = Object.fromEntries(['a', 'b', 'c', 'd', '.hidden'].map((d) => [`${d}/package-lock.json`, '{}']));
    const s = await open(rt, repo('many', { 'package-lock.json': '{}', 'x/y/package-lock.json': '{}', ...lock }));
    await s.prepare();
    expect(installs(rt).map((e) => e.cwd)).toEqual(['/workspace', '/workspace/a', '/workspace/b']);
    await s.close();
  });

  it('stops at the first failing install and reports it as data', async () => {
    const rt = new FakeRuntime();
    rt.execResult = (argv) => (argv.join(' ').includes('/sys/class/net') ? { stdout: 'lo\n' } : argv.includes('npm') ? { exitCode: 1, stderr: 'boom' } : {});
    const s = await open(rt, repo('fail', { 'a/package-lock.json': '{}', 'b/package-lock.json': '{}' }));
    const prep = await s.prepare();
    expect(installs(rt)).toHaveLength(1);
    expect(prep.install).toMatchObject({ exitCode: 1, stderr: 'boom' });
    await s.close();
  });

  it('prepare({ install: false }) detaches the network at once and installs nothing', async () => {
    const rt = new FakeRuntime();
    const s = await open(rt, repo('plain', { 'package-lock.json': '{}' }));
    const prep = await s.prepare({ install: false });
    expect(prep.install).toBeNull();
    expect(installs(rt)).toEqual([]);
    expect(rt.calls).toEqual(['create', 'copyIn', 'disconnect']);
    expect(s.phase).toBe('ready');
    await s.close();
  });

  it('diff({ maxBytes }) raises the cap up to 2 MB and no further', async () => {
    const rt = new FakeRuntime();
    const s = await open(rt, repo('d', { 'a.txt': 'a' }));
    await s.prepare({ install: false });
    const capOfLastExec = () => rt.execOpts.at(-1)!.maxOutputBytes;
    await s.diff();
    expect(capOfLastExec()).toBe(256 * 1024);
    await s.diff({ maxBytes: 2 * 1024 * 1024 });
    expect(capOfLastExec()).toBe(2 * 1024 * 1024);
    await s.diff({ maxBytes: 50 * 1024 * 1024 });
    expect(capOfLastExec()).toBe(2 * 1024 * 1024);
    await s.close();
  });
});
