// Real-container tests. Run: RUN_SANDBOX_TESTS=1 npm run test:container (needs SANDBOX_RUNTIME_BIN, default podman, and the image).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliContainerRuntime } from './cli-container-runtime.js';
import { HostGit } from './host-git.js';
import { SandboxService } from './sandbox.service.js';
import { SandboxPathError, type SandboxInput } from './sandbox.types.js';
import type { SandboxSession } from './sandbox-session.js';
import { makeSandboxTools } from './sandbox-tools.js';

const BIN = process.env.SANDBOX_RUNTIME_BIN ?? 'podman';
const IMAGE = process.env.SANDBOX_IMAGE ?? 'docker.io/library/node:22-bookworm';
const TOKEN = 'ghp_ContainerSpecFakeToken0123456789abcdef';
const SENTINEL = 'forger-backend-secret-sentinel-9f3a1c';

const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: tmpdir() } });

/** A zero-dependency Node project with a node:test test. */
function makeFixture(root: string, name: string, passing: boolean, extra: Record<string, string> = {}): string {
  const dir = join(root, name);
  mkdirSync(join(dir, 'test'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', scripts: { test: 'node --test' } }));
  writeFileSync(join(dir, 'sum.js'), 'exports.sum = (a, b) => a + b;\n');
  writeFileSync(join(dir, 'test', 'sum.test.js'), `const t = require('node:test'); const a = require('node:assert');\nt('sum', () => a.equal(require('../sum').sum(1, 2), ${passing ? 3 : 4}));\n`);
  for (const [f, c] of Object.entries(extra)) writeFileSync(join(dir, f), c);
  gitIn(root, 'init', '-q', '-b', 'main', dir);
  gitIn(dir, 'add', '-A');
  gitIn(dir, '-c', 'user.name=t', '-c', 'user.email=t@e.com', 'commit', '-q', '-m', 'init');
  return dir;
}

describe.skipIf(!process.env.RUN_SANDBOX_TESTS)('sandbox with a real container runtime', () => {
  const runtime = new CliContainerRuntime(BIN);
  const service = new SandboxService(runtime, new HostGit({ allowLocalRepos: true }), { bin: BIN, image: IMAGE, maxConcurrent: 4, lifetimeMs: 20 * 60_000 });
  const extras: string[] = [];
  let root: string;
  let passing: string;
  let failing: string;
  let s: SandboxSession;

  const open = async (repo: string, extra: Partial<SandboxInput> = {}) => {
    const sess = await service.open({ runId: `t${Math.random().toString(36).slice(2, 8)}`, teamId: 't', projectId: 'p', repoUrl: repo, ...extra });
    const prep = await sess.prepare();
    return { sess, prep };
  };
  const ownedIds = async () => (await runtime.listOwned()).map((c) => c.id);

  beforeAll(async () => {
    if (!(await runtime.imageAvailable(IMAGE))) await runtime.pullImage(IMAGE);
    root = mkdtempSync(join(tmpdir(), 'forger-container-spec-'));
    passing = makeFixture(root, 'passing', true);
    failing = makeFixture(root, 'failing', false);
    process.env.FORGER_SENTINEL_SECRET = SENTINEL; // must never reach a container
    ({ sess: s } = await open(passing, { token: TOKEN }));
  });

  afterAll(async () => {
    delete process.env.FORGER_SENTINEL_SECRET;
    for (const id of extras) await runtime.remove(id).catch(() => undefined);
    await service.destroyAll();
    rmSync(root, { recursive: true, force: true });
  });

  it('prepares: clone on the host, copy in, no network afterwards, runs the real tests', async () => {
    expect(s.phase).toBe('ready');
    expect(s.baseCommit).toMatch(/^[0-9a-f]{40}$/);
    const nics = await s.run('ls /sys/class/net');
    expect(nics.stdout.trim()).toBe('lo');
    expect((await s.run('npm test')).exitCode).toBe(0);
    const { sess: bad } = await open(failing);
    const res = await bad.run('npm test');
    expect(res.exitCode).not.toBe(0);
    expect(res.stdout + res.stderr).toMatch(/fail/i);
    await bad.close();
  });

  it('applies the documented flags (inspect, /proc)', async () => {
    const [id] = (await runtime.listOwned()).filter((c) => c.labels['forger.sandbox'] === s.runId).map((c) => c.id);
    const info = JSON.parse(execFileSync(BIN, ['inspect', '--format', '{{json .HostConfig}}', id!], { encoding: 'utf8' })) as Record<string, unknown>;
    expect(info.Privileged).toBe(false);
    expect(info.ReadonlyRootfs).toBe(true);
    expect(info.CapAdd ?? []).toEqual([]);
    expect((await s.run('grep CapEff /proc/self/status')).stdout).toMatch(/CapEff:\s+0+\s/);
    expect((await s.run('grep NoNewPrivs /proc/self/status')).stdout).toMatch(/NoNewPrivs:\s+1/);
    expect(info.PidsLimit).toBe(256);
    expect(info.Memory).toBe(2 * 1024 ** 3);
    expect(JSON.stringify(info.SecurityOpt)).toContain('no-new-privileges');
    expect((info.Binds as string[] | null) ?? []).toEqual([]);
    expect((info.PortBindings as object | null) ?? {}).toEqual({});
    const cfg = JSON.parse(execFileSync(BIN, ['inspect', '--format', '{{json .Config.User}}', id!], { encoding: 'utf8' })) as string;
    expect(cfg).toBe('1000:1000');
    expect(JSON.parse(execFileSync(BIN, ['inspect', '--format', '{{json .Mounts}}', id!], { encoding: 'utf8' })) as unknown[]).toEqual([]);
  });

  it('holds no secret and no host path', async () => {
    const env = (await s.run('env')).stdout;
    expect(env).not.toContain(SENTINEL);
    expect(env).not.toContain(TOKEN);
    for (const [k, v] of Object.entries(process.env)) {
      if (v && v.length >= 12 && /KEY|SECRET|TOKEN|PASSWORD|URL/.test(k)) expect(env).not.toContain(v);
    }
    expect((await s.run(`test -e ${passing} || test -e /home/${process.env.USER ?? 'nobody'}/Desktop`)).exitCode).not.toBe(0);
    expect((await s.run(`test -e ${root}`)).exitCode).not.toBe(0);
    expect((await s.run('grep -rl "' + TOKEN + '" /workspace /tmp 2>/dev/null; true')).stdout.trim()).toBe('');
    expect((await s.readFile('.git/config')).content).not.toContain(TOKEN);
  });

  it('has no network in phase 2: a connection and a DNS lookup both fail', async () => {
    const script = `const dns=require('dns'),net=require('net');dns.lookup('example.com',e=>{console.log('dns',e&&e.code);const c=net.connect({host:'1.1.1.1',port:53,timeout:4000});c.on('connect',()=>{console.log('CONNECTED');process.exit()}).on('error',e=>{console.log('net',e.code);process.exit()}).on('timeout',()=>{console.log('net timeout');process.exit()})})`;
    await s.writeFile('net.js', script);
    const r = await s.run('node /workspace/net.js', { timeoutMs: 20_000 });
    expect(r.stdout).not.toContain('CONNECTED');
    expect(r.stdout).toMatch(/dns (EAI_AGAIN|ENOTFOUND|ECONNREFUSED)/);
    expect(r.stdout).toMatch(/net (ENETUNREACH|EHOSTUNREACH)|net timeout/);
  });

  it('enforces the filesystem rules', async () => {
    for (const p of ['/etc/x', '/usr/x', '/x', '/workspace/../etc/x']) expect((await s.run(`touch ${p}`)).exitCode).not.toBe(0);
    expect((await s.run('touch /workspace/ok /tmp/ok')).exitCode).toBe(0);
    expect((await s.run('id -u')).stdout.trim()).toBe('1000');
  });

  it('contains a pid bomb and still removes the container', async () => {
    const { sess } = await open(passing);
    const count = await sess.run('for i in $(seq 1 600); do sleep 20 & done 2>/dev/null; sleep 1; ls /proc | grep -c "^[0-9]"', { timeoutMs: 20_000 });
    expect(Number(count.stdout.trim())).toBeLessThanOrEqual(260);
    const bomb = await sess.run(':(){ :|:& };:; sleep 30', { timeoutMs: 3_000 });
    expect(bomb.timedOut || bomb.destroyed || bomb.exitCode !== 0).toBe(true);
    const before = await ownedIds();
    await sess.close();
    const after = await ownedIds();
    expect(after.length).toBe(before.length - 1);
  });

  it('caps memory', async () => {
    const { sess } = await open(passing);
    const r = await sess.run('node -e "const a=[];for(;;)a.push(Buffer.alloc(100*1024*1024,1))"', { timeoutMs: 60_000 });
    expect(r.exitCode).not.toBe(0);
    await sess.close();
  });

  it('kills a command that exceeds its timeout inside the container', async () => {
    const r = await s.run('sleep 300 & setsid sleep 301 & sleep 300', { timeoutMs: 1_500 });
    expect(r.timedOut).toBe(true);
    const left = await s.run('for p in /proc/[0-9]*; do tr "\\0" " " < $p/cmdline 2>/dev/null; echo; done | grep -c "[s]leep 30"');
    expect(left.stdout.trim()).toBe('0');
  });

  it('truncates huge output', async () => {
    const r = await s.run('yes | head -c 5000000');
    expect(r.truncated).toBe(true);
    expect(r.stdout.length).toBeLessThan(20 * 1024);
    expect(r.stdout).toContain('[output truncated]');
  });

  it('rejects path escapes in every file tool (.., absolute, symlinks)', async () => {
    await s.run('ln -s /etc /workspace/etc-link; ln -s /etc/passwd /workspace/pw-link; ln -s /tmp /workspace/tmp-link; ln -s sum.js /workspace/ok-link');
    const bad = ['../x', '/etc/passwd', '/workspace/../etc/passwd', 'etc-link', 'etc-link/passwd', 'pw-link', 'tmp-link/new'];
    for (const p of bad) {
      await expect(s.readFile(p)).rejects.toBeInstanceOf(SandboxPathError);
      await expect(s.listFiles(p)).rejects.toBeInstanceOf(SandboxPathError);
      await expect(s.search('root', p)).rejects.toBeInstanceOf(SandboxPathError);
      await expect(s.writeFile(p, 'pwned')).rejects.toBeInstanceOf(SandboxPathError);
      await expect(s.run('true', { cwd: p })).rejects.toBeInstanceOf(SandboxPathError);
    }
    expect((await s.run('test -e /tmp/new')).exitCode).not.toBe(0);
    expect((await s.readFile('ok-link')).content).toContain('exports.sum');
    // the tool adapter returns the same refusals as data
    const tools = makeSandboxTools(s, {});
    const out = await (tools.read_file as unknown as { execute: (a: unknown, o: unknown) => Promise<unknown> }).execute({ path: 'pw-link' }, {});
    expect(out).toHaveProperty('error');
  });

  it('leaves generated files out of the diff, but never real edits to tracked files', async () => {
    await s.run('mkdir -p dist coverage sub/build .cache && echo x > tsconfig.build.tsbuildinfo && echo x > sub/tsbuildinfo-not-an-artifact.txt && echo y > dist/out.js && echo z > coverage/c.txt && echo w > sub/build/o.js && echo v > .cache/k && echo l > run.log');
    await s.writeFile('src/feature.js', 'module.exports = 1;\n');
    const files = await s.changedFiles();
    expect(files).toContain('src/feature.js');
    expect(files).toContain('sub/tsbuildinfo-not-an-artifact.txt'); // only the real artifact patterns are excluded, by name
    for (const junk of ['tsconfig.build.tsbuildinfo', 'dist/out.js', 'coverage/c.txt', 'sub/build/o.js', '.cache/k', 'run.log']) expect(files).not.toContain(junk);
    const { diff } = await s.diff();
    expect(diff).toContain('src/feature.js');
    expect(diff).not.toMatch(/tsbuildinfo\n|dist\/out|coverage\/c|build\/o\.js|run\.log/);
    expect((await s.numstat()).map((f) => f.path)).not.toContain('dist/out.js');
    // a TRACKED file is reported even when its path matches a generated pattern
    const setup = await s.run('mkdir -p out && echo a > out/tracked.txt && git -c safe.directory=/workspace add -f out/tracked.txt && git -c safe.directory=/workspace -c user.name=t -c user.email=t@e.com commit -qm t && echo b >> out/tracked.txt');
    expect(setup.exitCode, setup.stdout + setup.stderr).toBe(0);
    expect(await s.changedFiles()).toContain('out/tracked.txt');
    await s.run('git -c safe.directory=/workspace reset -q --hard HEAD~1 || true');
  });

  it('write_file refuses to write inside .git (it decides what git diff reports)', async () => {
    for (const p of ['.git/config', '.GIT/hooks/pre-commit', '.git./config', 'sub/.git/x', 'GIT~1/config']) {
      await expect(s.writeFile(p, '[core]\n')).rejects.toThrow(/Writing inside \.git is not allowed/);
    }
    // a file that merely has .git in its name is fine
    await s.writeFile('notes.gitignore.txt', 'ok\n');
    expect((await s.readFile('notes.gitignore.txt')).content).toBe('ok\n');
    expect((await s.run('git config --get core.hooksPath || echo none')).stdout).not.toMatch(/forger-pwned/);
  });

  it('writes, reads, lists and searches inside /workspace; diff reflects real edits', async () => {
    await s.writeFile('src/new.js', 'module.exports = "needle";\n');
    await s.writeFile('sum.js', 'exports.sum = (a, b) => b + a;\n');
    await s.run('rm package.json');
    expect((await s.readFile('src/new.js')).content).toContain('needle');
    expect((await s.listFiles('.')).some((f) => f.endsWith('new.js'))).toBe(true);
    expect(await s.search('needle')).toContain('src/new.js');
    const { diff, truncated } = await s.diff();
    expect(truncated).toBe(false);
    expect(diff).toContain('+++ b/src/new.js');
    expect(diff).toContain('+exports.sum = (a, b) => b + a;');
    expect(diff).toContain('deleted file mode');
    expect(await s.changedFiles()).toEqual(expect.arrayContaining(['package.json', 'src/new.js', 'sum.js']));
  });

  it('phase 1 has network: installs one tiny public package, phase 2 does not', async () => {
    const { sess, prep } = await open(passing, { installCommand: 'npm install --no-audit --no-fund left-pad@1.3.0' });
    expect(prep.install?.exitCode).toBe(0);
    expect((await sess.run('node -e "console.log(JSON.stringify(require(\'left-pad\')(\'a\',3)))"')).stdout.trim()).toBe('"  a"');
    expect((await sess.run('ls /sys/class/net')).stdout.trim()).toBe('lo');
    await sess.close();
  });

  it('detects a lockfile and returns a failed install as data', async () => {
    const lock = JSON.stringify({ name: 'locked', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'locked', version: '1.0.0' } } });
    const locked = makeFixture(root, 'locked', true, { 'package-lock.json': lock });
    const a = await open(locked);
    expect(a.prep.install?.command).toBe('npm ci');
    expect(a.prep.install?.exitCode).toBe(0);
    await a.sess.close();
    const b = await open(passing, { installCommand: 'echo broken >&2; exit 3' });
    expect(b.prep.install).toMatchObject({ exitCode: 3 });
    expect(b.prep.install?.stderr).toContain('broken');
    expect(b.sess.phase).toBe('ready');
    await b.sess.close();
  });

  it('close() is idempotent and removes the container', async () => {
    const { sess } = await open(passing);
    const before = await ownedIds();
    await sess.close();
    await sess.close();
    expect((await ownedIds()).length).toBe(before.length - 1);
    await expect(sess.run('true')).rejects.toThrow(/closed/);
  });

  it('enforces the lifetime cap on a real container', async () => {
    const short = new SandboxService(runtime, new HostGit({ allowLocalRepos: true }), { bin: BIN, image: IMAGE, maxConcurrent: 1, lifetimeMs: 4_000 });
    const sess = await short.open({ runId: 'lifetime1', teamId: 't', projectId: 'p', repoUrl: passing });
    await sess.prepare();
    await new Promise((r) => setTimeout(r, 5_500));
    expect(sess.phase).toBe('closed');
    expect((await runtime.listOwned()).some((c) => c.labels['forger.sandbox'] === 'lifetime1')).toBe(false);
  });

  it('cleanup removes only labelled dead-owner or own containers, never anything else', async () => {
    const spec = (name: string, labels: Record<string, string>) => ({
      name, image: IMAGE, labels, env: { PATH: '/usr/local/bin:/usr/bin:/bin' }, memory: '256m', cpus: '1', pidsLimit: 64, workspaceMb: 16, tmpMb: 16,
    });
    const tag = Math.random().toString(36).slice(2, 8);
    const unrelated = await runtime.create(spec(`forger-spec-unrelated-${tag}`, { 'forger.other': '1' }));
    const foreignLive = await runtime.create(spec(`forger-spec-live-${tag}`, { 'forger.sandbox': 'x', 'forger.sandbox.owner': 'other', 'forger.sandbox.pid': String(process.pid) }));
    const stale = await runtime.create(spec(`forger-spec-stale-${tag}`, { 'forger.sandbox': 'x', 'forger.sandbox.owner': 'dead', 'forger.sandbox.pid': '4194000' }));
    extras.push(unrelated, foreignLive, stale);
    expect(await service.sweepOrphans()).toBeGreaterThanOrEqual(1);
    const names = execFileSync(BIN, ['ps', '-a', '--format', '{{.ID}}'], { encoding: 'utf8' });
    const alive = (id: string) => names.split('\n').some((l) => id.startsWith(l.trim()) && l.trim().length > 0);
    expect(alive(unrelated)).toBe(true);
    expect(alive(foreignLive)).toBe(true);
    expect(alive(stale)).toBe(false);
    await service.destroyAll();
    const after = execFileSync(BIN, ['ps', '-a', '--format', '{{.ID}}'], { encoding: 'utf8' });
    expect(after.split('\n').some((l) => l.trim() && unrelated.startsWith(l.trim()))).toBe(true);
    expect(after.split('\n').some((l) => l.trim() && foreignLive.startsWith(l.trim()))).toBe(true);
    expect(await runtime.listOwned().then((l) => l.every((c) => c.labels['forger.sandbox.owner'] !== service.ownerId))).toBe(true);
    s = (await open(passing)).sess; // keep later hooks happy
  });
});
