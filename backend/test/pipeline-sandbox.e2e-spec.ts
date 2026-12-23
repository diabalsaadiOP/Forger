import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ModelRegistry } from '../src/ai/model-registry.js';
import { AppModule } from '../src/app.module.js';
import { REPO_CREDENTIALS, SETTINGS_READER, type RoleSetup, type SettingsReader } from '../src/contracts/services.js';
import { Neo4jService } from '../src/graph/neo4j.service.js';
import { PipelineService } from '../src/pipeline/pipeline.service.js';
import { projects } from '../src/projects/projects.schema.js';
import * as projectsSchema from '../src/projects/projects.schema.js';
import { seed } from '../src/projects/seed.js';
import * as runsSchema from '../src/runs/runs.schema.js';
import * as foundationSchema from '../src/foundation/foundation.schema.js';
import * as usageSchema from '../src/usage/usage.schema.js';
import { runs } from '../src/runs/runs.schema.js';
import { HostGit } from '../src/sandbox/host-git.js';
import { SandboxService } from '../src/sandbox/sandbox.service.js';
import { CurrentTeam } from '../src/session/current-team.js';
import { seedFoundation } from './foundation-fixtures.js';
import { createTestDatabase, type TestDatabase } from './db-test-utils.js';
import { FakeSandboxService, type FakeMode } from './fake-sandbox.js';
import { devSummary, qaVerdict, sandboxHappy, sandboxModel, type SbScript } from './sandbox-model.js';

// The real AppModule on a throwaway Postgres schema; a fake sandbox (in-memory workspace) and a scripted tool-calling model.
// No container, no Google call, no Neo4j (a graph double), nothing pushed anywhere but a local bare repository.
const flash = 'gemini-3.5-flash-lite';
const models = [{ id: flash, label: 'Gemini 3.5 Flash-Lite · Google' }];
const roles: RoleSetup[] = (['architect', 'dev', 'qa', 'review'] as const).map((role) => ({ role, label: role, models, defaultModelId: flash, pinnedSkills: [] }));
const settingsDouble: SettingsReader = {
  counts: async () => ({ skills: 0, mcpServers: 0 }),
  runTools: async () => ({ skills: { total: 0, team: 0, project: 0 }, mcpServers: [], needsApproval: [] }),
  personas: async () => [{ id: 'enterprise-saas', name: 'Enterprise SaaS', summary: 'Formal tone.' }],
  roleSetups: async () => roles,
  models: async () => models,
};
const body = { request: 'Make sum robust', personaId: 'enterprise-saas', models: { architect: flash, dev: flash, qa: flash, review: flash } };
const TOKEN = 'ghp_E2eSandboxTokenMarker0123456789abc';
const TEAM = `sbx-${randomUUID().slice(0, 8)}`;
const FILES = {
  'package.json': '{"name":"fx","scripts":{"test":"node --test"}}\n',
  'src/sum.js': 'exports.sum = (a, b) => a + b;\n',
  'test/sum.test.js': "const t = require('node:test');\nt('sum', () => {});\n",
};
const gitEnv = { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e.com', ...a], { cwd, env: gitEnv, encoding: 'utf8' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SYMLINK_DIFF = 'diff --git a/link b/link\nnew file mode 120000\nindex 0000000..1111111\n--- /dev/null\n+++ b/link\n@@ -0,0 +1 @@\n+/etc/passwd\n\\ No newline at end of file\n';

describe('Pipeline on the sandbox (e2e, fake sandbox, scripted model)', () => {
  let t: TestDatabase;
  let pool: Pool;
  let db: NodePgDatabase;
  let app: INestApplication<App>;
  let pipeline: PipelineService;
  let root: string;
  let bare: string;
  const fake = new FakeSandboxService();
  const gitHost = new HostGit({ allowLocalRepos: true });
  const creds = { token: TOKEN as string | null, getToken: async () => creds.token };
  let script: SbScript = sandboxHappy;
  const mock = sandboxModel(() => script);
  const written: string[] = [];
  const http = () => request(app.getHttpServer());

  const get = async (id: string) => (await http().get(`/api/runs/${id}`).expect(200)).body;
  const waitFor = async (id: string, status: string) => {
    const deadline = Date.now() + 25_000;
    for (;;) {
      const run = await get(id);
      if (run.status === status) return run;
      if (Date.now() > deadline) throw new Error(`run ${id} stayed ${run.status} (${run.stage}: ${run.notice}), expected ${status}`);
      await sleep(25);
    }
  };
  const toGate = async () => {
    const id = (await http().post('/api/projects/client-portal/runs').send(body).expect(201)).body.runId as string;
    await waitFor(id, 'waiting');
    return id;
  };
  const approve = async (id: string) => http().post(`/api/runs/${id}/approve`).send({}).expect(200);
  /** Plan, approve, and wait for the end state. */
  const runTo = async (status: string) => {
    const id = await toGate();
    await approve(id);
    return { id, run: await waitFor(id, status) };
  };
  const branches = () => git(bare, 'branch', '--list').trim();
  const setScript = (next: SbScript) => (script = next);
  const start = (mode: FakeMode = 'ok', over: Partial<FakeSandboxService> = {}) => {
    fake.reset(mode);
    fake.base = { ...FILES };
    Object.assign(fake, over);
    script = sandboxHappy;
    creds.token = TOKEN;
    for (const k of Object.keys(mock.calls) as (keyof typeof mock.calls)[]) mock.calls[k] = 0;
    mock.prompts.length = 0;
  };
  const setRepo = (repoUrl: string) => db.update(projects).set({ repoUrl }).where(eq(projects.id, 'client-portal'));

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'forger-sbx-e2e-'));
    bare = join(root, 'remote.git');
    const seedDir = join(root, 'seed');
    git(root, 'init', '-q', '--bare', '-b', 'main', bare);
    git(root, 'clone', '-q', bare, seedDir);
    for (const [f, c] of Object.entries(FILES)) {
      mkdirSync(dirname(join(seedDir, f)), { recursive: true });
      writeFileSync(join(seedDir, f), c);
    }
    git(seedDir, 'add', '-A');
    git(seedDir, 'commit', '-q', '-m', 'init');
    git(seedDir, 'push', '-q', 'origin', 'HEAD:main');

    t = await createTestDatabase('pipesbx', { ...projectsSchema, ...runsSchema, ...usageSchema, ...foundationSchema });
    const direct = (process.env.DATABASE_URL ?? '').replace('-pooler', '');
    pool = new Pool({ connectionString: direct, max: 6, options: `-c search_path=${t.schemaName}` });
    db = drizzle({ client: pool });
    const graph = { read: async () => [], write: async () => undefined };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ModelRegistry)
      .useValue(Object.assign(new ModelRegistry({ get: () => 'k' } as never), { languageModel: () => mock.model }))
      .overrideProvider(SETTINGS_READER)
      .useValue(settingsDouble)
      .overrideProvider(getDrizzleToken())
      .useValue(db)
      .overrideProvider(Neo4jService)
      .useValue(graph)
      .overrideProvider(CurrentTeam)
      .useValue({ teamId: TEAM, team: { id: TEAM, name: 'Test team' }, user: { name: 'Diab', role: 'owner' } })
      .overrideProvider(SandboxService)
      .useValue(fake)
      .overrideProvider(HostGit)
      .useValue(gitHost)
      .overrideProvider(REPO_CREDENTIALS)
      .useValue(creds)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    pipeline = app.get(PipelineService);
    await seed(db, TEAM);
    await seedFoundation(db, TEAM, ['client-portal']);
    await setRepo(bare);
    // everything the process writes (Nest logs included) is scanned for the token at the end
    for (const stream of [process.stdout, process.stderr]) {
      const orig = stream.write.bind(stream);
      vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown, ...rest: never[]) => {
        written.push(String(chunk));
        return orig(chunk as never, ...rest);
      }) as never);
    }
  }, 60_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await pool?.end();
    await t?.teardown();
    rmSync(root, { recursive: true, force: true });
  }, 60_000);

  beforeEach(() => start());
  afterEach(async () => {
    await pipeline.whenIdle();
    // cleanup on every exit path: nothing open, and every session was closed exactly once
    expect([...fake.live]).toEqual([]);
    for (const s of fake.sessions) expect(s.closeCalls).toBe(1);
  });

  it('plans from the real repository in a short-lived session without install, closed before the gate', async () => {
    setScript((c) => (c.role === 'architect' && c.step === 0 ? { tool: 'read_file', input: { path: 'package.json' } } : sandboxHappy(c)));
    const id = await toGate();
    expect(fake.prepares).toEqual([{ runId: id, install: false }]);
    expect(fake.live.size).toBe(0); // nothing waits at the approval gate holding a container
    const run = await get(id);
    expect(run.plan.toolCalls).toEqual(['read_file “package.json”']);
    expect(mock.prompts.find((p) => p.role === 'architect')!.text).toContain('Role: Architect. Ground the plan in the real repository');
  });

  it('happy path: real diff, QA ran the tests, the branch lands in the repository, close() once, patch download', async () => {
    const { id, run } = await runTo('done');
    expect(run).toMatchObject({ mode: 'sandbox', branchPushed: true, stage: 'Done' });
    expect(run.notice).toBeUndefined();
    expect(run.result.files).toEqual([{ path: 'src/sum.js', added: 1, removed: 1 }]);
    expect(run.result.qa).toMatchObject({ headline: 'Tests passed: `npm test`', commands: [{ command: 'npm test', exitCode: 0, timedOut: false }] });
    expect(run.result.patchAvailable).toBe(true);
    expect(run.result.branchUrl).toBeUndefined(); // the fixture is a local repository, not github.com
    expect(run.result.review.notes).toContain(`Pushed to forger/${id}.`);
    expect(run.stages.every((s: { state: string }) => s.state === 'done')).toBe(true);
    // the commit really is in the bare repository
    expect(branches()).toContain(`forger/${id}`);
    expect(git(bare, 'log', '--format=%an %s', `forger/${id}`, '-1').trim()).toBe(`Forger forger: ${id}`);
    expect(git(bare, 'show', `forger/${id}:src/sum.js`)).toBe('exports.sum = (a, b) => a + b + 0;\n');
    // the token went to the sandbox service for the host-side clone only, never into a prompt
    expect(fake.opens.every((o) => o.token === TOKEN)).toBe(true);
    expect(mock.prompts.some((p) => p.text.includes(TOKEN))).toBe(false);
    // one build session, installed with network, with the plan session before it
    expect(fake.prepares).toEqual([
      { runId: id, install: false },
      { runId: id, install: true },
    ]);
    // the patch is served as data
    const res = await http().get(`/api/runs/${id}/patch`).expect(200);
    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="${id}.patch"`);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.text).toContain('+exports.sum = (a, b) => a + b + 0;');
    expect(res.text).toContain('diff --git a/src/sum.js b/src/sum.js');
  });

  it('shows the phase while running: Preparing sandbox, Installing dependencies, Dev working, QA running tests, Reviewing, Publishing branch', async () => {
    start('ok', { prepareMs: 250, installMs: 900 });
    setScript(async (c) => {
      await sleep(120);
      return sandboxHappy(c);
    });
    const realPush = gitHost.push.bind(gitHost);
    const slowPush = vi.spyOn(gitHost, 'push').mockImplementation(async (...a) => {
      await sleep(250);
      return realPush(...a);
    });
    const id = await toGate();
    const seen = new Set<string>();
    const activity = new Set<string>();
    await approve(id);
    const poll = (async () => {
      for (;;) {
        const run = await get(id);
        if (run.status !== 'running') return;
        if (run.notice) seen.add(run.notice);
        for (const a of run.activity ?? []) activity.add(a.text); // what Dev is doing, live
        const current = run.stages.find((s: { state: string }) => s.state === 'current');
        if (current?.meta) expect([run.notice, 'running']).toContain(current.meta); // stage meta and notice carry the same phase text
        await sleep(15);
      }
    })();
    await poll;
    await waitFor(id, 'done');
    expect([...seen]).toEqual(expect.arrayContaining(['Preparing sandbox', 'Installing dependencies', 'Dev working', 'QA running tests', 'Reviewing', 'Publishing branch']));
    expect([...activity]).toContain('Wrote src/sum.js (1 lines)'); // the run page can follow Dev's writes while it works
    expect((await get(id)).activity).toBeUndefined(); // and there is no feed once the run is over
    slowPush.mockRestore();
  });

  it('the engineering standards: Dev is given them, a change that breaks a hard limit is sent back before QA with the measured reasons, and the retry passes', async () => {
    const big = `${Array.from({ length: 320 }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`;
    setScript((c) => {
      if (c.role !== 'dev' || !c.tools) return sandboxHappy(c);
      if (c.step > 0) return { final: devSummary };
      return { tool: 'write_file', input: { path: 'src/big.ts', content: c.call === 1 ? big : 'export const v = 1;\n' } }; // the same workspace: the second attempt rewrites the file
    });
    const { run } = await runTo('done');
    expect(mock.calls.dev).toBe(2);
    expect(mock.calls.qa).toBe(1); // the first attempt never reached QA
    const dev = mock.prompts.filter((p) => p.role === 'dev' && p.text.includes('Role: Dev.'));
    expect(dev[0]!.text).toContain('<engineering_standards>');
    expect(dev[0]!.text).toContain('Small, single-purpose pieces');
    expect(dev[1]!.text).toContain('The engineering standards check failed');
    expect(dev[1]!.text).toContain('src/big.ts has 320 lines; the limit is 300');
    expect(run.result.sendBacks).toBe(1);
  });

  it('a Dev that keeps breaking the standards ends the run failed with the reason, after two send-backs', async () => {
    const big = `${Array.from({ length: 320 }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`;
    setScript((c) => (c.role === 'dev' && c.tools ? (c.step > 0 ? { final: devSummary } : { tool: 'write_file', input: { path: 'src/big.ts', content: big } }) : sandboxHappy(c)));
    const { run } = await runTo('failed');
    expect(run.notice).toContain('still breaks the engineering standards after 2 send-backs');
    expect(run.notice).toContain('src/big.ts has 320 lines');
    expect(mock.calls.qa).toBe(0);
  });

  it('QA is grounded: a failing test command forces a send-back whatever the model says, in the same workspace; the retry passes', async () => {
    let tests = 0;
    fake.runHandler = (command) => (command === 'npm test' && ++tests === 1 ? { exitCode: 1, stdout: 'not ok 1 - sum', stderr: 'AssertionError: 3 !== 4' } : { exitCode: 0 });
    // the model claims a pass on the first QA call although the tests failed
    const { id, run } = await runTo('done');
    expect(mock.calls.dev).toBe(2);
    expect(mock.calls.qa).toBe(2);
    expect(fake.sessions.filter((s) => s.runId === id)).toHaveLength(2); // plan session + exactly one build session for both attempts
    const build = fake.sessions.at(-1)!;
    expect(build.commands.filter((c) => c === 'npm test')).toHaveLength(2);
    expect(run.result).toMatchObject({ sendBacks: 1, qa: { headline: 'Tests passed: `npm test`' } });
    expect(run.result.qa.commands).toEqual([{ command: 'npm test', exitCode: 0, timedOut: false }]);
    expect(run.stages[2]).toMatchObject({ label: 'Dev', meta: '2 attempts' });
    expect(run.stages[3].note).toEqual({ text: 'sent back once', tone: 'warn' });
    const devRetry = mock.prompts.filter((p) => p.role === 'dev')[1]!.text;
    expect(devRetry).toContain('Tests failed');
    expect(devRetry).toContain('AssertionError: 3 !== 4');
    expect(branches()).toContain(`forger/${id}`);
  });

  it('QA that keeps failing ends the run failed after 2 send-backs; nothing is pushed, the patch stays downloadable', async () => {
    fake.runHandler = () => ({ exitCode: 1, stderr: 'boom' });
    const { id, run } = await runTo('failed');
    expect(mock.calls.dev).toBe(3);
    expect(run.notice).toBe('QA still failing after 2 send-backs (3 attempts): needs a human.');
    expect(run).toMatchObject({ mode: 'sandbox', branchPushed: false });
    expect(branches()).not.toContain(id);
    await http().get(`/api/runs/${id}/patch`).expect(200);
  });

  it('no test command: the headline says so plainly and the verdict is not a pass, yet the run goes on to Review', async () => {
    setScript((c) => (c.role === 'qa' ? { final: qaVerdict({ headline: 'All tests pass', detail: 'All tests passed.', noTestsReason: 'the project has no test script' }) } : sandboxHappy(c)));
    const { run } = await runTo('done');
    expect(run.result.qa.headline).toBe('No tests were run: the project has no test script');
    expect(run.result.qa.commands).toEqual([]);
    expect(JSON.stringify(run.result.qa)).not.toMatch(/pass/i);
    expect(run.branchPushed).toBe(true);
  });

  it('Review can send work back to the same workspace', async () => {
    setScript((c) => (c.role === 'review' && c.call === 1 ? { final: { verdict: 'changes', headline: 'Rename it', notes: ['use a clearer name'] } } : sandboxHappy(c)));
    const { id, run } = await runTo('done');
    expect(mock.calls.dev).toBe(2);
    expect(fake.sessions.filter((s) => s.runId === id)).toHaveLength(2);
    expect(run.stages[4].note).toEqual({ text: 'sent back once', tone: 'warn' });
    expect(mock.prompts.filter((p) => p.role === 'dev')[1]!.text).toContain('use a clearer name');
  });

  it('Dev that changes nothing is asked once more, then the run fails with a clear notice', async () => {
    setScript((c) => (c.role === 'dev' ? { final: devSummary } : sandboxHappy(c)));
    const { run } = await runTo('failed');
    expect(mock.calls.dev).toBe(2);
    expect(run.notice).toBe('Dev did not change any files after being asked twice: needs a human. It called no tools.');
    expect(run.stages.find((s: { label: string }) => s.label === 'Dev').note).toEqual({ text: 'failed', tone: 'bad' });
    expect(run).not.toHaveProperty('result');
  });

  it.each([
    ['down', 'the sandbox runtime or image is not available'],
    ['busy', 'all sandboxes are busy'],
    ['clone-fail', 'the repository could not be cloned'],
    ['url-bad', 'the repository URL is not usable'],
    ['install-fail', 'dependency install failed'],
    ['prepare-fail', 'the sandbox could not start'],
  ] as const)('falls back to the text pipeline when the sandbox is unusable (%s)', async (mode, reason) => {
    start(mode);
    const { id, run } = await runTo('done');
    expect(run).toMatchObject({ mode: 'text', branchPushed: false, notice: `Sandbox unavailable: ${reason}. Ran as a text-only proposal.` });
    expect(run.result.qa.headline).toMatch(/^Desk check .*no tests were run/);
    expect(run.result.qa).not.toHaveProperty('commands');
    expect(run.result.patchAvailable).toBe(false);
    expect(run.result.review.notes.at(-1)).toBe('Nothing was run: the patch is a proposal and no repository was changed.');
    expect(branches()).not.toContain(id);
    await http().get(`/api/runs/${id}/patch`).expect(404);
    expect(fake.live.size).toBe(0);
  });

  it('cancel while a command runs: the command and the sandbox are aborted, the worker never overwrites cancelled, close() once', async () => {
    start('ok', { hold: new Promise<void>(() => undefined) });
    setScript((c) => (c.role === 'dev' && c.step === 0 ? { tool: 'run_command', input: { command: 'sleep 600' } } : sandboxHappy(c)));
    const id = await toGate();
    await approve(id);
    for (let i = 0; i < 200 && !fake.holding; i++) await sleep(20);
    expect(fake.holding).toBe(true);
    const res = await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    expect(res.body).toMatchObject({ status: 'cancelled', stage: 'Cancelled' });
    await pipeline.whenIdle();
    expect(fake.runAborted).toBe(true);
    expect(await get(id)).toMatchObject({ status: 'cancelled', stage: 'Cancelled' });
    expect(await get(id)).not.toHaveProperty('result');
    expect(mock.calls.qa).toBe(0);
    expect(fake.sessions.at(-1)!.closeCalls).toBe(1);
    expect(branches()).not.toContain(id);
  });

  it('a model error in a tool loop fails the run with a safe notice and still closes the sandbox', async () => {
    setScript((c) => {
      if (c.role === 'dev') throw new Error("provider exploded at https://internal.example");
      return sandboxHappy(c);
    });
    const { run } = await runTo('failed');
    expect(run.notice).toMatch(/^The Dev agent could not finish/);
    expect(JSON.stringify(run)).not.toMatch(/exploded|internal.example/);
  });

  describe('publish refusals and notices: the patch stays available, nothing is pushed', () => {
    const refused = async (why: string) => {
      const { id, run } = await runTo('done');
      expect(run).toMatchObject({ mode: 'sandbox', branchPushed: false, notice: `Not pushed: the change was refused (${why}). The patch is available to download.` });
      expect(run.result.patchAvailable).toBe(true);
      expect(run.result.branchUrl).toBeUndefined();
      expect(run.result.review.notes.at(-1)).toBe(run.notice);
      expect(branches()).not.toContain(`forger/${id}`);
      await http().get(`/api/runs/${id}/patch`).expect(200);
    };
    it('a workflow file', async () => {
      setScript((c) => (c.role === 'dev' && c.step === 0 ? { tool: 'write_file', input: { path: '.github/workflows/ci.yml', content: 'on: push\n' } } : sandboxHappy(c)));
      await refused('it touches .github/workflows/');
    });
    it('a symlink', async () => {
      fake.onSession = (s) => {
        s.diffOverride = { diff: SYMLINK_DIFF, truncated: false };
      };
      await refused('it adds a symlink');
    });
    it('.gitmodules', async () => {
      setScript((c) => (c.role === 'dev' && c.step === 0 ? { tool: 'write_file', input: { path: 'x/.gitmodules', content: '[submodule "a"]\n' } } : sandboxHappy(c)));
      await refused('it touches .gitmodules');
    });
    it('over 2 MB (a truncated diff)', async () => {
      fake.onSession = (s) => {
        s.diffOverride = { diff: 'diff --git a/x b/x\n', truncated: true };
      };
      const { id, run } = await runTo('done');
      expect(run.notice).toBe('Not pushed: the patch is larger than 2 MB and was truncated. The truncated patch is available to download.');
      expect(run).toMatchObject({ branchPushed: false });
      expect(branches()).not.toContain(`forger/${id}`);
    });
    it('no repository token: skipped with the exact notice', async () => {
      creds.token = null;
      const { id, run } = await runTo('done');
      expect(run.notice).toBe('Not pushed: no repository token is set for this project.');
      expect(run).toMatchObject({ branchPushed: false });
      expect(run.result.patchAvailable).toBe(true);
      expect(fake.opens.some((o) => o.token)).toBe(false);
      expect(branches()).not.toContain(`forger/${id}`);
    });
  });

  it('a failed push is reported without any credential, and branchPushed stays false', async () => {
    const failing = vi.spyOn(gitHost, 'push').mockRejectedValue(new Error(`git push failed: fatal: unable to access 'https://x-access-token:${TOKEN}@github.com/acme/w.git/': The requested URL returned error: 403`));
    const { id, run } = await runTo('done');
    expect(run).toMatchObject({ branchPushed: false, notice: 'Not pushed: the push failed (authentication failed). The patch is available to download.' });
    expect(branches()).not.toContain(`forger/${id}`);
    failing.mockRestore();
  });

  it('on github.com a successful push gives the branch link and passes the token only to host git', async () => {
    await setRepo('github.com/acme/widgets');
    const spies: { mockRestore: () => void }[] = [];
    try {
      const calls: string[] = [];
      spies.push(
        vi.spyOn(gitHost, 'clone').mockImplementation(async (_u, _d, o) => void calls.push(`clone:${o?.token}`)),
        vi.spyOn(gitHost, 'createBranch').mockResolvedValue(),
        vi.spyOn(gitHost, 'applyPatch').mockResolvedValue(),
        vi.spyOn(gitHost, 'commitAll').mockResolvedValue('b'.repeat(40)),
        vi.spyOn(gitHost, 'push').mockImplementation(async (_d, branch, o) => void calls.push(`push:${branch}:${o?.token}`)),
      );
      const { id, run } = await runTo('done');
      expect(run).toMatchObject({ branchPushed: true, result: { branchUrl: `https://github.com/acme/widgets/tree/forger/${id}` } });
      expect(calls).toEqual(expect.arrayContaining([`push:forger/${id}:${TOKEN}`]));
    } finally {
      for (const spy of spies) spy.mockRestore();
      await setRepo(bare);
    }
  });

  it('GET /runs/:id/patch: 404 for an unknown run and for another team', async () => {
    await http().get('/api/runs/run-nope/patch').expect(404);
    const [row] = await db.select().from(runs).where(eq(runs.teamId, TEAM));
    await db.insert(runs).values({ ...row!, teamId: 'other-team', id: 'run-xteam', artifacts: { ...row!.artifacts!, patchText: 'diff --git a/s b/s\n' } });
    await http().get('/api/runs/run-xteam/patch').expect(404);
    await db.delete(runs).where(eq(runs.id, 'run-xteam'));
  });

  it('restart recovery also asks the sandbox service to sweep orphaned containers', async () => {
    await pipeline.recoverInterrupted();
    expect(fake.sweeps).toBe(1);
  });

  it('no token anywhere: not in a prompt, a log line, a stored run or a response', async () => {
    const all = await db.select().from(runs);
    expect(JSON.stringify(all)).not.toContain(TOKEN);
    expect(mock.prompts.some((p) => p.text.includes(TOKEN))).toBe(false);
    expect(written.join('')).not.toContain(TOKEN);
  });
});
