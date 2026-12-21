// Real-container test of the whole build phase. Run: RUN_SANDBOX_TESTS=1 npm run test:container (needs podman and the image).
// The real AppModule (throwaway Postgres schema, graph double) with the REAL SandboxService and a real Podman sandbox;
// the only fakes are the scripted model (no Gemini) and a local bare repository as the "remote" (HostGit allowLocalRepos, never set in production).
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { ModelRegistry } from '../ai/model-registry.js';
import { AppModule } from '../app.module.js';
import { REPO_CREDENTIALS, SETTINGS_READER, type RoleSetup, type SettingsReader } from '../contracts/services.js';
import { Neo4jService } from '../graph/neo4j.service.js';
import { projects } from '../projects/projects.schema.js';
import * as projectsSchema from '../projects/projects.schema.js';
import { seed } from '../projects/seed.js';
import * as runsSchema from '../runs/runs.schema.js';
import * as foundationSchema from '../foundation/foundation.schema.js';
import * as usageSchema from '../usage/usage.schema.js';
import { CliContainerRuntime } from '../sandbox/cli-container-runtime.js';
import { HostGit } from '../sandbox/host-git.js';
import { SandboxService } from '../sandbox/sandbox.service.js';
import { CurrentTeam } from '../session/current-team.js';
import { seedFoundation } from '../../test/foundation-fixtures.js';
import { createTestDatabase, type TestDatabase } from '../../test/db-test-utils.js';
import { devSummary, qaVerdict, sandboxHappy, sandboxModel, type SbScript } from '../../test/sandbox-model.js';
import { PipelineService } from './pipeline.service.js';

const BIN = process.env.SANDBOX_RUNTIME_BIN ?? 'podman';
const IMAGE = process.env.SANDBOX_IMAGE ?? 'docker.io/library/node:22-bookworm';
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
const body = { request: 'Add a double() helper with a test', personaId: 'enterprise-saas', models: { architect: flash, dev: flash, qa: flash, review: flash } };
const TEAM = `sbxc-${randomUUID().slice(0, 8)}`;
const TOKEN = 'ghp_ContainerPipelineTokenMarker0123456789';
const FILES: Record<string, string> = {
  'package.json': '{"name":"fixture","version":"1.0.0","scripts":{"test":"node --test"}}\n',
  'sum.js': 'exports.sum = (a, b) => a + b;\n',
  'test/sum.test.js': "const t = require('node:test');\nconst a = require('node:assert');\nt('sum', () => a.equal(require('../sum').sum(1, 2), 3));\n",
};
const env = { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e.com', ...a], { cwd, env, encoding: 'utf8' });
const DOUBLE = 'exports.double = (n) => n * 2;\n';
const DOUBLE_TEST = (expected: number) => `const t = require('node:test');\nconst a = require('node:assert');\nt('double', () => a.equal(require('../double').double(2), ${expected}));\n`;

describe.skipIf(!process.env.RUN_SANDBOX_TESTS)('whole build phase on a real container sandbox', () => {
  let t: TestDatabase;
  let pool: Pool;
  let db: NodePgDatabase;
  let app: INestApplication<App>;
  let pipeline: PipelineService;
  let root: string;
  let bare: string;
  let script: SbScript = sandboxHappy;
  const mock = sandboxModel(() => script);
  const http = () => request(app.getHttpServer());
  const get = async (id: string) => (await http().get(`/api/runs/${id}`).expect(200)).body;
  const waitFor = async (id: string, status: string) => {
    const deadline = Date.now() + 170_000;
    for (;;) {
      const run = await get(id);
      if (run.status === status) return run;
      if (Date.now() > deadline) throw new Error(`run ${id} stayed ${run.status} (${run.stage}: ${run.notice}), expected ${status}`);
      await new Promise((r) => setTimeout(r, 500));
    }
  };
  const runTo = async (status: string) => {
    const id = (await http().post('/api/projects/client-portal/runs').send(body).expect(201)).body.runId as string;
    await waitFor(id, 'waiting');
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    return { id, run: await waitFor(id, status) };
  };
  const owned = async () => (await new CliContainerRuntime(BIN).listOwned()).length;

  beforeAll(async () => {
    const runtime = new CliContainerRuntime(BIN);
    if (!(await runtime.imageAvailable(IMAGE))) await runtime.pullImage(IMAGE);
    process.env.SANDBOX_RUNTIME_BIN = BIN;
    process.env.SANDBOX_IMAGE = IMAGE;
    root = mkdtempSync(join(tmpdir(), 'forger-pipe-container-'));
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

    t = await createTestDatabase('pipectr', { ...projectsSchema, ...runsSchema, ...usageSchema, ...foundationSchema });
    pool = new Pool({ connectionString: (process.env.DATABASE_URL ?? '').replace('-pooler', ''), max: 6, options: `-c search_path=${t.schemaName}` });
    db = drizzle({ client: pool });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ModelRegistry)
      .useValue(Object.assign(new ModelRegistry({ get: () => 'k' } as never), { languageModel: () => mock.model }))
      .overrideProvider(SETTINGS_READER)
      .useValue(settingsDouble)
      .overrideProvider(getDrizzleToken())
      .useValue(db)
      .overrideProvider(Neo4jService)
      .useValue({ read: async () => [], write: async () => undefined })
      .overrideProvider(CurrentTeam)
      .useValue({ teamId: TEAM, team: { id: TEAM, name: 'Test team' }, user: { name: 'Diab', role: 'owner' } })
      .overrideProvider(HostGit)
      .useValue(new HostGit({ allowLocalRepos: true })) // the explicit test-only option: production never sets it
      .overrideProvider(REPO_CREDENTIALS)
      .useValue({ getToken: async () => TOKEN })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    pipeline = app.get(PipelineService);
    expect(app.get(SandboxService)).toBeInstanceOf(SandboxService);
    await seed(db, TEAM);
    await seedFoundation(db, TEAM, ['client-portal']);
    await db.update(projects).set({ repoUrl: bare }).where(eq(projects.id, 'client-portal'));
  }, 300_000);

  afterAll(async () => {
    await app?.close(); // destroyAll() of the sandbox service
    await pool?.end();
    await t?.teardown();
    rmSync(root, { recursive: true, force: true });
  }, 120_000);

  beforeEach(() => {
    mock.prompts.length = 0;
  });

  afterEach(async () => {
    await pipeline.whenIdle();
    expect(await owned()).toBe(0); // no sandbox outlives its run, on any exit path
  });

  it('Dev edits and adds a test, QA really runs node --test, the branch lands in the bare repository', async () => {
    script = (c) => {
      if (c.role === 'dev' && c.tools) {
        if (c.step === 0) return { tool: 'write_file', input: { path: 'double.js', content: DOUBLE } };
        if (c.step === 1) return { tool: 'write_file', input: { path: 'test/double.test.js', content: DOUBLE_TEST(4) } };
        if (c.step === 2) return { tool: 'run_command', input: { command: 'node --test' } };
        return { final: devSummary };
      }
      if (c.role === 'qa' && c.tools) return c.step === 0 ? { tool: 'run_command', input: { command: 'node --test' } } : { final: qaVerdict({ headline: 'Looks right' }) };
      return sandboxHappy(c);
    };
    const { id, run } = await runTo('done');
    expect(run).toMatchObject({ mode: 'sandbox', branchPushed: true, stage: 'Done' });
    expect(run.notice).toBeUndefined();
    expect(run.result.files.map((f: { path: string }) => f.path).sort()).toEqual(['double.js', 'test/double.test.js']);
    expect(run.result.qa.headline).toBe('Tests passed: `node --test`');
    expect(run.result.qa.commands).toEqual([{ command: 'node --test', exitCode: 0, timedOut: false }]);
    expect(run.result.patchAvailable).toBe(true);
    // the commit is really in the bare repository
    expect(git(bare, 'branch', '--list').trim()).toContain(`forger/${id}`);
    const log = git(bare, 'log', '--format=%an <%ae> %s', `forger/${id}`, '-2').trim().split('\n');
    expect(log[0]).toBe(`Forger <forger@localhost> forger: ${id}`);
    expect(git(bare, 'show', `forger/${id}:double.js`)).toBe(DOUBLE);
    expect(git(bare, 'show', `forger/${id}:test/double.test.js`)).toContain('double');
    const patch = (await http().get(`/api/runs/${id}/patch`).expect(200)).text;
    expect(patch).toContain('diff --git a/double.js b/double.js');
    expect(JSON.stringify(run)).not.toContain(TOKEN);
    expect(mock.prompts.some((p) => p.text.includes(TOKEN))).toBe(false);
  });

  it('a project without a GitHub repo: the run clones its local folder, and the branch is created inside that folder (no token, no push)', async () => {
    const created = (await http().post('/api/projects').send({ name: 'Local Real' }).expect(201)).body;
    const folder = created.localPath as string;
    for (const [f, c] of Object.entries(FILES)) {
      mkdirSync(dirname(join(folder, f)), { recursive: true });
      writeFileSync(join(folder, f), c);
    }
    git(folder, 'add', '-A');
    git(folder, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'add the fixture');
    await seedFoundation(db, TEAM, [created.id]); // approved documents: straight to the Architect
    script = (c) => {
      if (c.role === 'dev' && c.tools) {
        if (c.step === 0) return { tool: 'write_file', input: { path: 'double.js', content: DOUBLE } };
        if (c.step === 1) return { tool: 'write_file', input: { path: 'test/double.test.js', content: DOUBLE_TEST(4) } };
        return { final: devSummary };
      }
      if (c.role === 'qa' && c.tools) return c.step === 0 ? { tool: 'run_command', input: { command: 'node --test' } } : { final: qaVerdict({ headline: 'Looks right' }) };
      return sandboxHappy(c);
    };
    const id = (await http().post(`/api/projects/${created.id}/runs`).send(body).expect(201)).body.runId as string;
    await waitFor(id, 'waiting');
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    const run = await waitFor(id, 'done');
    expect(run).toMatchObject({ mode: 'sandbox', branchPushed: true, stage: 'Done' });
    expect(run.notice).toContain(`forger/${id}`);
    expect(run.notice).toContain(folder);
    expect(run.result.branchUrl).toBeUndefined(); // there is no GitHub page for a local branch
    expect(run.result.qa.headline).toBe('Tests passed: `node --test`');
    // the branch is really in the local folder, with the change, while the user's checkout is untouched
    expect(git(folder, 'branch', '--list').trim()).toContain(`forger/${id}`);
    expect(git(folder, 'show', `forger/${id}:double.js`)).toBe(DOUBLE);
    expect(git(folder, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
    expect(existsSync(join(folder, 'double.js'))).toBe(false);
    expect(mock.prompts.some((p) => p.text.includes(TOKEN))).toBe(false);
  });

  it('a test that really fails (exit 1 in the container) forces QA to fail whatever the model says; nothing is pushed', async () => {
    script = (c) => {
      if (c.role === 'dev' && c.tools) return c.step === 0 ? { tool: 'write_file', input: { path: 'test/double.test.js', content: DOUBLE_TEST(5) } } : { final: devSummary };
      if (c.role === 'dev') return sandboxHappy(c);
      if (c.role === 'qa' && c.tools) return c.step === 0 ? { tool: 'run_command', input: { command: 'node --test' } } : { final: qaVerdict({ headline: 'All tests pass' }) };
      return sandboxHappy(c);
    };
    // double.js is missing, so the new test throws: a real failing run
    const { id, run } = await runTo('failed');
    expect(run.notice).toBe('QA still failing after 2 send-backs (3 attempts): needs a human.');
    expect(run.branchPushed).toBe(false);
    expect(git(bare, 'branch', '--list').trim()).not.toContain(`forger/${id}`);
    expect(mock.prompts.filter((p) => p.role === 'dev')[1]!.text).toContain('Tests failed');
  });
});
