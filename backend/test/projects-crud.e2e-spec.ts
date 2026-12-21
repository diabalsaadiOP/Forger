import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ModelRegistry } from '../src/ai/model-registry.js';
import { AppModule } from '../src/app.module.js';
import * as chatSchema from '../src/chat/chat.schema.js';
import { conversations, messages } from '../src/chat/chat.schema.js';
import { SETTINGS_READER, type RoleSetup, type SettingsReader } from '../src/contracts/services.js';
import { Neo4jService } from '../src/graph/neo4j.service.js';
import { PipelineService } from '../src/pipeline/pipeline.service.js';
import * as projectsSchema from '../src/projects/projects.schema.js';
import { projects } from '../src/projects/projects.schema.js';
import * as runsSchema from '../src/runs/runs.schema.js';
import { seedFoundation } from './foundation-fixtures.js';
import * as foundationSchema from '../src/foundation/foundation.schema.js';
import * as usageSchema from '../src/usage/usage.schema.js';
import { runCounters, runs } from '../src/runs/runs.schema.js';
import { HostGit } from '../src/sandbox/host-git.js';
import { SandboxService } from '../src/sandbox/sandbox.service.js';
import { CurrentTeam } from '../src/session/current-team.js';
import * as settingsSchema from '../src/settings/settings.schema.js';
import { settingsItems } from '../src/settings/settings.schema.js';
import { createTestDatabase, createTestGraph, loadTestEnv, type TestDatabase, type TestGraph } from './db-test-utils.js';
import { FakeSandboxService } from './fake-sandbox.js';
import { sandboxHappy, sandboxModel, type SbScript } from './sandbox-model.js';

// The real AppModule on a throwaway Postgres schema and a unique test team in Aura. Sandbox and model are stubs: no container, no Google.
const flash = 'gemini-3.5-flash-lite';
const models = [{ id: flash, label: 'Gemini 3.5 Flash-Lite · Google' }];
const roles: RoleSetup[] = (['architect', 'dev', 'qa', 'review'] as const).map((role) => ({ role, label: role, models, defaultModelId: flash, pinnedSkills: [] }));
const personas = [
  { id: 'enterprise-saas', name: 'Enterprise SaaS', summary: 'Formal tone.' },
  { id: 'fintech-api', name: 'Fintech API', summary: 'Careful.' },
];
const settingsDouble: SettingsReader = {
  counts: async () => ({ skills: 0, mcpServers: 0 }),
  runTools: async () => ({ skills: { total: 0, team: 0, project: 0 }, mcpServers: [], needsApproval: [] }),
  personas: async () => personas,
  roleSetups: async () => roles,
  models: async () => models,
};
const body = { request: 'Make sum robust', personaId: 'enterprise-saas', models: { architect: flash, dev: flash, qa: flash, review: flash } };
const FILES = { 'package.json': '{"name":"fx","scripts":{"test":"node --test"}}\n', 'src/sum.js': 'exports.sum = (a, b) => a + b;\n' };
const gitEnv = { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e.com', ...a], { cwd, env: gitEnv, encoding: 'utf8' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const valid = { name: 'Billing Service', repoUrl: 'github.com/acme/billing' };

describe('Projects create and delete (e2e)', () => {
  let t: TestDatabase;
  let g: TestGraph;
  let pool: Pool;
  let db: NodePgDatabase;
  let app: INestApplication<App>;
  let pipeline: PipelineService;
  let root: string;
  let bare: string;
  let TEAM: string;
  let OTHER_GRAPH_TEAM: string;
  let graphDown = false;
  const fake = new FakeSandboxService();
  let script: SbScript = sandboxHappy;
  const mock = sandboxModel(() => script);
  const http = () => request(app.getHttpServer());

  const rowsOf = async (table: typeof runs | typeof projects | typeof settingsItems | typeof conversations, team: string, projectId: string) => {
    const col = table === projects ? projects.id : (table as typeof runs).projectId;
    return db.select().from(table as typeof runs).where(and(eq((table as typeof runs).teamId, team), eq(col as typeof runs.projectId, projectId)));
  };
  const nodeCount = async (team: string, projectId: string) =>
    (await g.graph.read<{ c: number }>(team, 'MATCH (n {teamId: $teamId, projectId: $projectId}) RETURN count(n) AS c', { projectId }))[0]!.c;
  const addNodes = (team: string, projectId: string) =>
    g.graph.write(
      team,
      `CREATE (:Run {teamId: $teamId, projectId: $projectId, id: 'seed-run', testRun: $t})
       CREATE (:Artifact {teamId: $teamId, projectId: $projectId, id: 'seed-art', testRun: $t})
       CREATE (:Decision {teamId: $teamId, projectId: $projectId, id: 'seed-dec', testRun: $t})`,
      { projectId, t: g.testRun },
    );
  /** A project with a run, a project-scope setting, a chat with two messages, an encrypted token blob and three graph nodes. */
  const seedProject = async (team: string, id: string, graphTeam = team) => {
    await db.insert(projects).values({ teamId: team, id, name: id, repoUrl: 'github.com/a/b', personaId: 'enterprise-saas', repoTokenEncrypted: 'v1:blob' });
    await db.insert(runs).values({ teamId: team, id: `run-${id}-${Math.random().toString(36).slice(2, 8)}`, projectId: id, request: 'r', status: 'done', stage: 'Done', branch: 'b', personaName: 'p', startedBy: 'u', startedAt: new Date(), stages: [] });
    await db.insert(settingsItems).values({ id: `set-${team}-${id}`, teamId: team, projectId: id, kind: 'skills', name: `skill-${id}`, description: '' });
    const conv = `conv-${team}-${id}`;
    await db.insert(conversations).values({ id: conv, teamId: team, projectId: id, title: 't' });
    await db.insert(messages).values([
      { id: `${conv}-1`, teamId: team, conversationId: conv, role: 'user', text: 'hi', position: 1 },
      { id: `${conv}-2`, teamId: team, conversationId: conv, role: 'assistant', text: 'hello', position: 2 },
    ]);
    await addNodes(graphTeam, id);
  };

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'forger-crud-e2e-'));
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

    t = await createTestDatabase('crud', { ...projectsSchema, ...runsSchema, ...usageSchema, ...foundationSchema, ...chatSchema, ...settingsSchema });
    g = createTestGraph('crud');
    TEAM = g.teamId;
    OTHER_GRAPH_TEAM = `${g.teamId}-b`; // nodes of another team, tagged by testRun for cleanup
    const direct = loadTestEnv().DATABASE_URL.replace('-pooler', '');
    pool = new Pool({ connectionString: direct, max: 6, options: `-c search_path=${t.schemaName}` });
    db = drizzle({ client: pool });
    const graph = {
      read: (...a: Parameters<Neo4jService['read']>) => (graphDown ? Promise.reject(new Error('graph down')) : g.graph.read(...a)),
      write: (...a: Parameters<Neo4jService['write']>) => (graphDown ? Promise.reject(new Error('graph down')) : g.graph.write(...a)),
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ModelRegistry)
      .useValue(Object.assign(new ModelRegistry({ get: () => 'k' } as never), { languageModel: () => mock.model }))
      .overrideProvider(SETTINGS_READER)
      .useValue(settingsDouble)
      .overrideProvider(getDrizzleToken())
      .useValue(db)
      .overrideProvider(Neo4jService)
      .useValue(graph)
      .overrideProvider(SandboxService)
      .useValue(fake)
      .overrideProvider(HostGit)
      .useValue(new HostGit({ allowLocalRepos: true }))
      .overrideProvider(CurrentTeam)
      .useValue({ teamId: TEAM, team: { id: TEAM, name: 'Test team' }, user: { name: 'Diab', role: 'owner' } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    pipeline = app.get(PipelineService);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await g.graph.write(g.teamId, 'MATCH (n {teamId: $teamId}) SET n.testRun = $testRun', { testRun: g.testRun });
    await g.cleanup();
    await pool?.end();
    await t?.teardown();
    rmSync(root, { recursive: true, force: true });
  }, 60_000);

  beforeEach(() => {
    graphDown = false;
    fake.reset('ok');
    fake.base = { ...FILES };
    script = sandboxHappy;
  });

  describe('POST /api/projects', () => {
    it.each([
      ['github.com/acme/billing'],
      ['https://github.com/acme/billing'],
      ['https://github.com/acme/billing.git'],
      ['https://www.github.com/acme/billing'],
      ['  HTTPS://GitHub.com/acme/billing.git/  '],
    ])('accepts %s and stores github.com/acme/billing', async (repoUrl) => {
      const name = `Form ${Math.random().toString(36).slice(2, 8)}`;
      const res = await http().post('/api/projects').send({ name, repoUrl }).expect(201);
      expect(res.body).toMatchObject({ name, repoUrl: 'github.com/acme/billing', persona: { id: '', name: 'Not set yet' }, status: 'idle', repoTokenSet: false });
      expect(await db.select().from(projects).where(eq(projects.id, res.body.id))).toMatchObject([{ teamId: TEAM, repoUrl: 'github.com/acme/billing' }]);
      expect((await http().get(`/api/projects/${res.body.id}`).expect(200)).body).toEqual(res.body);
    });

    it('derives the id from the name; no persona is assumed (a project gets its own from its Authenticity document); a chosen persona is kept', async () => {
      const a = await http().post('/api/projects').send({ name: "  Acme & Sons' App_v1.2  ", repoUrl: 'github.com/a/b', personaId: 'fintech-api' }).expect(201);
      expect(a.body).toMatchObject({ id: 'acme-sons-app-v1-2', name: "Acme & Sons' App_v1.2", persona: { id: 'fintech-api' } });
      const long = await http().post('/api/projects').send({ name: 'x'.repeat(60), repoUrl: 'github.com/a/b' }).expect(201);
      expect(long.body.id).toBe('x'.repeat(40));
      const lone = await http().post('/api/projects').send({ name: '---', repoUrl: 'github.com/a/b' }).expect(201);
      expect(lone.body.id).toBe('project');
    });

    it('the interview-based persona choice creates a project with no persona yet', async () => {
      const res = await http().post('/api/projects').send({ name: 'Interview Persona', repoUrl: 'github.com/a/b', personaId: 'interview' }).expect(201);
      expect(res.body.persona).toEqual({ id: '', name: 'Not set yet' });
    });

    describe('without a GitHub repository (opt-in): a local git folder', () => {
      const base = () => process.env.FORGER_PROJECTS_DIR!; // a temp directory in tests (test/global-cleanup.ts)
      const sh = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();

      it('no repo (omitted or empty) creates the project with a folder of its own, a first commit and no token', async () => {
        for (const [name, extra] of [['Local One', {}], ['Local Two', { repoUrl: '' }], ['Local Three', { repoUrl: '   ' }]] as const) {
          const res = await http().post('/api/projects').send({ name, ...extra }).expect(201);
          const dir = join(base(), res.body.id);
          expect(res.body).toMatchObject({ name, repoUrl: `local:${res.body.id}`, localPath: dir, repoTokenSet: false });
          expect(sh(dir, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
          expect(sh(dir, 'log', '--format=%s')).toBe('Initial commit');
          expect((await http().get(`/api/projects/${res.body.id}`).expect(200)).body.localPath).toBe(dir);
          expect((await db.select().from(projects).where(eq(projects.id, res.body.id)))[0]!.repoUrl).toBe(`local:${res.body.id}`);
        }
      });

      it('a GitHub project is unchanged: no folder, no localPath', async () => {
        const res = await http().post('/api/projects').send({ name: 'Github One', repoUrl: 'github.com/acme/one' }).expect(201);
        expect(res.body.repoUrl).toBe('github.com/acme/one');
        expect(res.body).not.toHaveProperty('localPath');
        expect(existsSync(join(base(), res.body.id))).toBe(false);
      });

      it('a folder that already exists is never reused: 409, the folder is untouched and no project row is left', async () => {
        mkdirSync(join(base(), 'already-there'));
        writeFileSync(join(base(), 'already-there', 'mine.txt'), 'keep me');
        const res = await http().post('/api/projects').send({ name: 'Already There' }).expect(409);
        expect(res.body.message).toContain('already exists');
        expect(await rowsOf(projects, TEAM, 'already-there')).toHaveLength(0);
        expect(existsSync(join(base(), 'already-there', 'mine.txt'))).toBe(true);
        expect(existsSync(join(base(), 'already-there', '.git'))).toBe(false);
      });

      it('has no GitHub token to set (400), and its run setup names the folder', async () => {
        const created = (await http().post('/api/projects').send({ name: 'No Token Here' }).expect(201)).body;
        const res = await http().put(`/api/projects/${created.id}/repo-token`).send({ token: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789' }).expect(400);
        expect(res.body.message).toContain('no GitHub repository');
        expect((await http().get(`/api/projects/${created.id}/run-setup`).expect(200)).body.repo).toBe(created.localPath);
      });

      it('deleting a local project keeps its folder: it holds the user\'s code', async () => {
        const created = (await http().post('/api/projects').send({ name: 'Keep My Folder' }).expect(201)).body;
        writeFileSync(join(created.localPath, 'work.txt'), 'my work');
        await http().delete(`/api/projects/${created.id}`).expect(204);
        expect(await rowsOf(projects, TEAM, created.id)).toHaveLength(0);
        expect(existsSync(join(created.localPath, 'work.txt'))).toBe(true);
        expect(existsSync(join(created.localPath, '.git'))).toBe(true);
      });
    });

    it('409 for a duplicate name, and for two names with the same slug; no row is added', async () => {
      await http().post('/api/projects').send({ name: 'Dup Name', repoUrl: 'github.com/a/b' }).expect(201);
      const again = await http().post('/api/projects').send({ name: 'Dup Name', repoUrl: 'github.com/a/c' }).expect(409);
      expect(again.body.message).toBe('A project named "Dup Name" already exists.');
      const slug = await http().post('/api/projects').send({ name: 'dup  name.', repoUrl: 'github.com/a/c' }).expect(409);
      expect(slug.body.message).toBe('A project named "dup  name." already exists.');
      expect(await db.select().from(projects).where(eq(projects.id, 'dup-name'))).toHaveLength(1);
    });

    it('400 for the reserved name "new" in any case, but "n e w" (slug n-e-w) is fine', async () => {
      for (const name of ['new', 'New', ' NEW ']) {
        const res = await http().post('/api/projects').send({ name, repoUrl: 'github.com/a/b' }).expect(400);
        expect(JSON.stringify(res.body)).toContain('reserved');
      }
      await http().post('/api/projects').send({ name: 'n e w', repoUrl: 'github.com/a/b' }).expect(201);
    });

    it.each([
      ['empty name', { name: '', repoUrl: valid.repoUrl }, 'project name'],
      ['blank name', { name: '   ', repoUrl: valid.repoUrl }, 'project name'],
      ['missing name', { repoUrl: valid.repoUrl }, 'project name'],
      ['name over 60', { name: 'a'.repeat(61), repoUrl: valid.repoUrl }, '60'],
      ['name with slash', { name: 'a/b', repoUrl: valid.repoUrl }, 'letters'],
      ['name with markup', { name: '<b>x</b>', repoUrl: valid.repoUrl }, 'letters'],
      ['name with a newline', { name: 'a\nb', repoUrl: valid.repoUrl }, 'letters'],
      ['name not a string', { name: 5, repoUrl: valid.repoUrl }, 'project name'],
      ['gitlab', { name: 'Ok', repoUrl: 'https://gitlab.com/a/b' }, 'github.com'],
      ['lookalike host', { name: 'Ok', repoUrl: 'https://github.com.evil.com/a/b' }, 'github.com'],
      ['http', { name: 'Ok', repoUrl: 'http://github.com/a/b' }, 'https'],
      ['ssh', { name: 'Ok', repoUrl: 'git@github.com:a/b.git' }, ''],
      ['ip host', { name: 'Ok', repoUrl: 'https://140.82.112.3/a/b' }, 'host'],
      ['ipv6 host', { name: 'Ok', repoUrl: 'https://[::1]/a/b' }, 'host'],
      ['decimal ip', { name: 'Ok', repoUrl: 'https://2130706433/a/b' }, 'host'],
      ['credentials', { name: 'Ok', repoUrl: 'https://user:pw@github.com/a/b' }, 'credentials'],
      ['token as user', { name: 'Ok', repoUrl: 'https://ghp_abc@github.com/a/b' }, 'credentials'],
      ['extra path', { name: 'Ok', repoUrl: 'github.com/a/b/tree/main' }, 'owner/repo'],
      ['owner only', { name: 'Ok', repoUrl: 'github.com/a' }, 'repository'],
      ['query', { name: 'Ok', repoUrl: 'https://github.com/a/b?x=1' }, 'repository'],
      ['port', { name: 'Ok', repoUrl: 'https://github.com:8443/a/b' }, 'port'],
      ['encoded char', { name: 'Ok', repoUrl: 'github.com/a/%41' }, 'letters'],
      ['dots only', { name: 'Ok', repoUrl: 'github.com/a/..' }, ''],
      ['over 300', { name: 'Ok', repoUrl: `github.com/a/${'b'.repeat(300)}` }, '300'],
      ['unknown persona', { ...valid, name: 'Ok', personaId: 'nope' }, 'persona'],
    ])('400 for %s', async (_n, payload, hint) => {
      const before = (await db.select().from(projects)).length;
      const res = await http().post('/api/projects').send(payload).expect(400);
      expect(JSON.stringify(res.body).toLowerCase()).toContain(hint);
      expect(await db.select().from(projects)).toHaveLength(before);
    });

    it('scopes by team: the same slug can exist in another team, and the row carries this team', async () => {
      await db.insert(projects).values({ teamId: 'team-other', id: 'shared-slug', name: 'Shared Slug', repoUrl: 'github.com/a/b', personaId: 'x' });
      const res = await http().post('/api/projects').send({ name: 'Shared Slug', repoUrl: 'github.com/a/b' }).expect(201);
      expect(res.body.id).toBe('shared-slug');
      expect((await db.select().from(projects).where(eq(projects.id, 'shared-slug'))).map((r) => r.teamId).sort()).toEqual([TEAM, 'team-other'].sort());
      expect((await http().get('/api/projects').expect(200)).body.map((p: { id: string }) => p.id)).toContain('shared-slug');
    });

    it('GET /api/personas lists the team personas', async () => {
      expect((await http().get('/api/personas').expect(200)).body).toEqual(personas);
    });
  });

  describe('DELETE /api/projects/:id', () => {
    it('removes everything of the project and leaves other projects, other teams and team data alone', async () => {
      await seedProject(TEAM, 'victim');
      await seedProject(TEAM, 'bystander');
      await seedProject('team-other', 'victim', OTHER_GRAPH_TEAM); // same project id in another team
      await db.insert(settingsItems).values({ id: 'team-level', teamId: TEAM, projectId: null, kind: 'skills', name: 'team-skill', description: '' });
      await db.insert(runCounters).values({ teamId: TEAM, last: 7 }).onConflictDoNothing();
      expect(await nodeCount(TEAM, 'victim')).toBe(3);

      await http().delete('/api/projects/victim').expect(204);

      expect(await rowsOf(projects, TEAM, 'victim')).toHaveLength(0); // the row with the encrypted token is gone
      expect(await rowsOf(runs, TEAM, 'victim')).toHaveLength(0);
      expect(await rowsOf(settingsItems, TEAM, 'victim')).toHaveLength(0);
      expect(await rowsOf(conversations, TEAM, 'victim')).toHaveLength(0);
      expect(await db.select().from(messages).where(eq(messages.conversationId, `conv-${TEAM}-victim`))).toHaveLength(0);
      expect(await nodeCount(TEAM, 'victim')).toBe(0);

      // intact: another project of the team, the same id in another team, team-level settings, the run counter
      expect(await rowsOf(projects, TEAM, 'bystander')).toHaveLength(1);
      expect(await rowsOf(runs, TEAM, 'bystander')).toHaveLength(1);
      expect(await rowsOf(settingsItems, TEAM, 'bystander')).toHaveLength(1);
      expect(await rowsOf(conversations, TEAM, 'bystander')).toHaveLength(1);
      expect(await db.select().from(messages).where(eq(messages.conversationId, `conv-${TEAM}-bystander`))).toHaveLength(2);
      expect(await nodeCount(TEAM, 'bystander')).toBe(3);
      expect(await rowsOf(projects, 'team-other', 'victim')).toHaveLength(1);
      expect(await rowsOf(runs, 'team-other', 'victim')).toHaveLength(1);
      expect(await rowsOf(conversations, 'team-other', 'victim')).toHaveLength(1);
      expect(await nodeCount(OTHER_GRAPH_TEAM, 'victim')).toBe(3);
      expect(await db.select().from(settingsItems).where(eq(settingsItems.id, 'team-level'))).toHaveLength(1);
      expect(await db.select().from(runCounters).where(eq(runCounters.teamId, TEAM))).toMatchObject([{ last: 7 }]);
      expect((await http().get('/api/projects').expect(200)).body.map((p: { id: string }) => p.id)).not.toContain('victim');
    });

    it('404 for an unknown project, for another team project, and the second delete is 404', async () => {
      expect((await http().delete('/api/projects/nope').expect(404)).body.message).toBe('Project not found.');
      await db.insert(projects).values({ teamId: 'team-other', id: 'not-mine', name: 'Not mine', repoUrl: 'github.com/a/b', personaId: 'x' });
      await http().delete('/api/projects/not-mine').expect(404);
      expect(await rowsOf(projects, 'team-other', 'not-mine')).toHaveLength(1);
      await http().post('/api/projects').send({ name: 'Twice', repoUrl: 'github.com/a/b' }).expect(201);
      await http().delete('/api/projects/twice').expect(204);
      expect((await http().delete('/api/projects/twice').expect(404)).body.message).toBe('Project not found.');
    });

    it('a project can be created again after it was deleted', async () => {
      await http().post('/api/projects').send({ name: 'Phoenix', repoUrl: 'github.com/a/b' }).expect(201);
      await http().delete('/api/projects/phoenix').expect(204);
      await http().post('/api/projects').send({ name: 'Phoenix', repoUrl: 'github.com/a/b' }).expect(201);
    });

    it('with the graph down it still answers 204, the Postgres rows are gone and the nodes stay tagged by project', async () => {
      await seedProject(TEAM, 'graph-down');
      graphDown = true;
      await http().delete('/api/projects/graph-down').expect(204);
      graphDown = false;
      expect(await rowsOf(projects, TEAM, 'graph-down')).toHaveLength(0);
      expect(await rowsOf(runs, TEAM, 'graph-down')).toHaveLength(0);
      expect(await nodeCount(TEAM, 'graph-down')).toBe(3); // leftovers: removable by teamId and projectId later
    });

    it('with a run in flight: the worker is aborted, the sandbox closed once, nothing is written afterwards and no node reappears', async () => {
      await db.insert(projects).values({ teamId: TEAM, id: 'inflight', name: 'Inflight', repoUrl: bare, personaId: 'enterprise-saas' });
      await seedFoundation(db, TEAM, ['inflight']); // approved documents: the run goes straight to the Architect
      fake.hold = new Promise<void>(() => undefined);
      script = (c) => (c.role === 'dev' && c.step === 0 ? { tool: 'run_command', input: { command: 'sleep 600' } } : sandboxHappy(c));
      const id = (await http().post('/api/projects/inflight/runs').send(body).expect(201)).body.runId as string;
      for (let i = 0; i < 500; i++) {
        const r = (await http().get(`/api/runs/${id}`).expect(200)).body;
        if (r.status === 'waiting') break;
        await sleep(40);
      }
      await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
      for (let i = 0; i < 300 && !fake.holding; i++) await sleep(20);
      expect(fake.holding).toBe(true);
      expect(await nodeCount(TEAM, 'inflight')).toBeGreaterThan(0); // the run node exists before the delete

      await http().delete('/api/projects/inflight').expect(204);

      // the response came back only after the worker finished
      expect(fake.runAborted).toBe(true);
      expect(fake.sessions.at(-1)!.closeCalls).toBe(1);
      expect([...fake.live]).toEqual([]);
      await pipeline.whenIdle(); // nothing left to wait for
      await sleep(200);
      expect(await rowsOf(runs, TEAM, 'inflight')).toHaveLength(0);
      expect(await rowsOf(projects, TEAM, 'inflight')).toHaveLength(0);
      expect(await nodeCount(TEAM, 'inflight')).toBe(0);
      expect(mock.calls.qa).toBe(0);
      for (const s of fake.sessions) expect(s.closeCalls).toBe(1);
      await http().get(`/api/runs/${id}`).expect(404);
    }, 60_000);

    it('a run waiting at the approval gate is cancelled and removed without a worker', async () => {
      await db.insert(projects).values({ teamId: TEAM, id: 'gated', name: 'Gated', repoUrl: bare, personaId: 'enterprise-saas' });
      await seedFoundation(db, TEAM, ['gated']);
      const id = (await http().post('/api/projects/gated/runs').send(body).expect(201)).body.runId as string;
      for (let i = 0; i < 500; i++) {
        if ((await http().get(`/api/runs/${id}`).expect(200)).body.status === 'waiting') break;
        await sleep(40);
      }
      await http().delete('/api/projects/gated').expect(204);
      await pipeline.whenIdle();
      expect(await rowsOf(runs, TEAM, 'gated')).toHaveLength(0);
      expect(await nodeCount(TEAM, 'gated')).toBe(0);
    }, 60_000);
  });
});
