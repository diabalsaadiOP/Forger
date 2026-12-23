import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { ModelRegistry } from '../src/ai/model-registry.js';
import { SETTINGS_READER, type RoleSetup, type SettingsReader } from '../src/contracts/services.js';
import { Neo4jService } from '../src/graph/neo4j.service.js';
import * as projectsSchema from '../src/projects/projects.schema.js';
import { projects } from '../src/projects/projects.schema.js';
import { seed } from '../src/projects/seed.js';
import * as runsSchema from '../src/runs/runs.schema.js';
import * as foundationSchema from '../src/foundation/foundation.schema.js';
import * as usageSchema from '../src/usage/usage.schema.js';
import { runs } from '../src/runs/runs.schema.js';
import { SandboxService } from '../src/sandbox/sandbox.service.js';
import { CurrentTeam } from '../src/session/current-team.js';
import { happy, scriptedModel, type Role, type Script } from './scripted-model.js';
import { seedFoundation } from './foundation-fixtures.js';
import { createTestDatabase, createTestGraph, loadTestEnv, type TestDatabase, type TestGraph } from './db-test-utils.js';
import { FakeSandboxService } from './fake-sandbox.js';

// Real AppModule on a throwaway Postgres schema, a test double for SETTINGS_READER, Aura for the Run nodes.
const models = [
  { id: 'claude-opus', label: 'Claude Opus · Anthropic' },
  { id: 'claude-sonnet', label: 'Claude Sonnet · Anthropic' },
  { id: 'gpt', label: 'GPT · OpenAI' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite · Google' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (preview) · Google' },
];
const roles: RoleSetup[] = (['architect', 'dev', 'qa', 'review'] as const).map((role, i) => ({
  role,
  label: `${i + 1} · ${role}`,
  models,
  defaultModelId: 'claude-sonnet',
  pinnedSkills: ['ponytail'],
  ...(role === 'architect' ? { gate: 'Approval gate: you approve the plan' } : {}),
}));
const personaNames: Record<string, string> = { 'enterprise-saas': 'Enterprise SaaS', 'fintech-api': 'Fintech API', 'forger-house': 'Forger house style' };
const personasFor = (projectId: string) =>
  [projectId === 'billing' ? 'fintech-api' : projectId === 'forger' ? 'forger-house' : 'enterprise-saas', 'forger-house']
    .filter((id, i, all) => all.indexOf(id) === i)
    .map((id) => ({ id, name: personaNames[id]!, summary: `${id} summary` }));

const settingsDouble: SettingsReader = {
  counts: async () => ({ skills: 14, mcpServers: 3 }),
  runTools: async () => ({ skills: { total: 14, team: 9, project: 5 }, mcpServers: ['github'], needsApproval: ['postgres.execute'] }),
  personas: async (_t, projectId) => personasFor(projectId),
  roleSetups: async () => roles,
  models: async () => models,
};

describe('Projects and runs (e2e)', () => {
  let t: TestDatabase;
  let g: TestGraph;
  let pool: Pool;
  let db: NodePgDatabase;
  let app: INestApplication<App>;
  let graphDown = false;
  const http = () => request(app.getHttpServer());
  const flash = 'gemini-3.5-flash-lite';
  const goodBody = { request: 'Add a CSV export', personaId: 'enterprise-saas', models: { architect: flash, dev: flash, qa: flash, review: 'gemini-3-flash-preview' } };
  // The scripted model: happy path, with an optional hold so a test can look at a run mid-flight.
  let hold: { role: Role; release: Promise<void> } | undefined;
  const script: Script = async (role, call, signal) => {
    if (hold?.role === role) {
      await Promise.race([hold.release, new Promise<never>((_, rej) => signal?.addEventListener('abort', () => rej(new Error('aborted'))))]);
    }
    return happy(role, call, signal);
  };
  const mock = scriptedModel(() => script);
  const waitFor = async (id: string, status: string) => {
    const deadline = Date.now() + 20_000;
    for (;;) {
      const body = (await http().get(`/api/runs/${id}`).expect(200)).body;
      if (body.status === status) return body;
      if (Date.now() > deadline) throw new Error(`run ${id} stayed ${body.status} (${body.stage}), expected ${status}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  beforeAll(async () => {
    t = await createTestDatabase('projects', { ...projectsSchema, ...runsSchema, ...usageSchema, ...foundationSchema });
    g = createTestGraph('projects');
    // A real pool (several connections, search_path pinned to the test schema) so concurrent starts really race.
    // The Neon pooler rejects the `options` startup parameter, so use the direct (unpooled) endpoint for several real connections.
    const direct = loadTestEnv().DATABASE_URL.replace('-pooler', '');
    pool = new Pool({ connectionString: direct, max: 6, options: `-c search_path=${t.schemaName}` });
    db = drizzle({ client: pool });

    // Wraps the real graph so one test can take it "down".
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
      .useValue(new FakeSandboxService()) // no containers and no clone from GitHub in these tests: runs take the text-only path
      .overrideProvider(CurrentTeam)
      .useValue({ teamId: g.teamId, team: { id: g.teamId, name: 'Test team' }, user: { name: 'Diab', role: 'owner' } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    await seed(db, g.teamId); // after init: the seeded `running` runs have no worker and must not be touched by recovery
    await seedFoundation(db, g.teamId, ['client-portal', 'billing', 'forger']);
  }, 60_000);

  afterAll(async () => {
    await app?.close(); // aborts and awaits every pipeline worker
    // Run nodes carry no testRun tag by design: tag the ones of this unique test team, then delete by tag.
    await g.graph.write(g.teamId, 'MATCH (n:Run {teamId: $teamId}) SET n.testRun = $testRun', { testRun: g.testRun });
    await g.cleanup();
    await pool.end();
    await t.teardown();
  }, 60_000);

  it('GET /api/projects returns Project[] derived from runs', async () => {
    const { body } = await http().get('/api/projects').expect(200);
    expect(body.map((p: { id: string }) => p.id).sort()).toEqual(['billing', 'client-portal', 'forger']);
    const byId = Object.fromEntries(body.map((p: { id: string }) => [p.id, p]));
    expect(byId['client-portal']).toMatchObject({
      name: 'Client portal',
      repoUrl: 'github.com/optimum/client-portal',
      persona: { id: 'enterprise-saas', name: 'Enterprise SaaS' },
      skillCount: 14,
      mcpCount: 3,
      status: 'waiting',
      waitingCount: 2,
      lastRun: { request: 'Add SSO login with Google', startedAt: expect.any(String) },
    });
    expect(byId['billing']).toMatchObject({ status: 'running', activeStage: 'QA' });
    expect(byId['billing']).not.toHaveProperty('waitingCount');
    expect(byId['forger']).toEqual(expect.objectContaining({ status: 'idle' }));
    expect(byId['forger']).not.toHaveProperty('lastRun');
  });

  it('GET /api/runs?recent=true returns RunSummary[] newest first', async () => {
    const { body } = await http().get('/api/runs?recent=true').expect(200);
    expect(body.map((r: { id: string }) => r.id)).toEqual(['run-143', 'run-141', 'run-142', 'run-139']);
    expect(body[3]).toEqual({
      id: 'run-139',
      projectId: 'billing',
      projectName: 'Billing service',
      request: 'Export invoices as CSV',
      status: 'done',
      stage: 'Done',
      branch: 'forger/run-139',
      startedAt: expect.any(String),
    });
    await http().get('/api/runs?recent=maybe').expect(400);
  });

  it('GET /api/runs/:id returns RunDetail, 404 for unknown', async () => {
    const done = (await http().get('/api/runs/run-139').expect(200)).body;
    expect(done).toMatchObject({ id: 'run-139', projectId: 'billing', projectName: 'Billing service', repoUrl: 'github.com/optimum/billing', status: 'done', startedBy: 'Diab' });
    expect(done.result.files).toHaveLength(5);
    expect(done).not.toHaveProperty('plan');
    const waiting = (await http().get('/api/runs/run-142').expect(200)).body;
    expect(waiting.plan.toolCallTotal).toBe(7);
    expect(waiting.stages.map((s: { state: string }) => s.state)).toEqual(['done', 'gate', 'pending', 'pending', 'pending']);
    const res = await http().get('/api/runs/run-999').expect(404);
    expect(res.body.message).toBe('Run not found.');
  });

  it('GET /api/projects/:id returns one Project, 404 for an unknown id', async () => {
    const { body } = await http().get('/api/projects/billing').expect(200);
    expect(body).toMatchObject({ id: 'billing', name: 'Billing service', status: 'running', activeStage: 'QA' });
    const missing = await http().get('/api/projects/nope').expect(404);
    expect(missing.body.message).toBe('Project not found.');
  });

  it('GET /api/projects/:id/run-setup matches RunSetup, 404 for unknown, degrades without the graph', async () => {
    const { body } = await http().get('/api/projects/billing/run-setup').expect(200);
    for (const role of body.roles) {
      expect(role.models.map((m: { id: string }) => m.id)).toEqual(['gemini-3.5-flash-lite', 'gemini-3-flash-preview']); // connected only
      expect(role.defaultModelId).toBe('gemini-3.5-flash-lite'); // the settings default (claude) is not connected
    }
    expect(body).toMatchObject({
      project: { id: 'billing', status: 'running' },
      repo: 'optimum/billing',
      baseBranch: 'main',
      nextBranch: 'forger/run-144',
      tools: { skills: { total: 14, team: 9, project: 5 }, mcpServers: ['github'], needsApproval: ['postgres.execute'] },
    });
    expect(body.personas[0].id).toBe('fintech-api'); // the project's own persona first
    expect(body.roles).toHaveLength(4);
    expect(Array.isArray(body.similarRuns)).toBe(true);
    await http().get('/api/projects/nope/run-setup').expect(404);

    graphDown = true;
    try {
      const down = await http().get('/api/projects/billing/run-setup').expect(200);
      expect(down.body.similarRuns).toEqual([]);
    } finally {
      graphDown = false;
    }
  });

  describe('POST /api/projects/:id/runs', () => {
    it('400 for invalid bodies and 404 for an unknown project', async () => {
      const bad = (body: object) => http().post('/api/projects/client-portal/runs').send(body);
      expect((await bad({ ...goodBody, request: '   ' }).expect(400)).body.message).toBeDefined();
      await bad({ ...goodBody, request: 'x'.repeat(4001) }).expect(400);
      await bad({ ...goodBody, models: { architect: 'claude-opus' } }).expect(400);
      await bad({}).expect(400);
      const persona = await bad({ ...goodBody, personaId: 'fintech-api' }).expect(400);
      expect(persona.body.message).toContain('Unknown persona');
      const model = await bad({ ...goodBody, models: { ...goodBody.models, qa: 'llama' } }).expect(400);
      expect(model.body.message).toContain('Unknown model');
      const unconnected = await bad({ ...goodBody, models: { ...goodBody.models, qa: 'gpt' } }).expect(400);
      expect(unconnected.body.message).toContain('not connected');
      await http().post('/api/projects/nope/runs').send(goodBody).expect(404);
    });

    it('creates a running run at the Architect, trims the request, syncs a Run node, then reaches the gate', async () => {
      let release!: () => void;
      hold = { role: 'architect', release: new Promise<void>((r) => (release = r)) };
      const { body } = await http()
        .post('/api/projects/client-portal/runs')
        .send({ ...goodBody, request: '  Add a CSV export  ' })
        .expect(201);
      expect(body.runId).toMatch(/^run-\d+$/);
      const run = (await http().get(`/api/runs/${body.runId}`).expect(200)).body;
      expect(run).toMatchObject({
        projectId: 'client-portal',
        request: 'Add a CSV export',
        status: 'running',
        stage: 'Architect',
        branch: `forger/${body.runId}`,
        personaName: 'Enterprise SaaS',
        startedBy: 'Diab',
        branchPushed: false,
      });
      expect(run.stages.map((s: { label: string }) => s.label)).toEqual(['Architect', 'Approve plan', 'Dev', 'QA', 'Review']);
      expect(run.stages[0]).toEqual({ label: 'Architect', state: 'current', meta: 'running' });
      const nodes = await g.graph.read<{ status: string; branch: string; projectId: string }>(
        g.teamId,
        'MATCH (r:Run {id: $id, teamId: $teamId}) RETURN r.status AS status, r.branch AS branch, r.projectId AS projectId',
        { id: body.runId },
      );
      expect(nodes).toEqual([{ status: 'running', branch: `forger/${body.runId}`, projectId: 'client-portal' }]);
      release();
      hold = undefined;
      const waiting = await waitFor(body.runId, 'waiting');
      expect(waiting.stage).toBe('Approval gate');
      expect(waiting.plan.approach).toContain('ThemeToggle');
    });

    it('still succeeds when the graph is down', async () => {
      graphDown = true;
      try {
        await http()
          .post('/api/projects/billing/runs')
          .send({ ...goodBody, personaId: 'fintech-api' })
          .expect(201);
      } finally {
        graphDown = false;
      }
    });

    it('never collides on concurrent starts', async () => {
      let release!: () => void;
      hold = { role: 'architect', release: new Promise<void>((r) => (release = r)) };
      const results = await Promise.all(
        Array.from({ length: 12 }, () =>
          http()
            .post('/api/projects/forger/runs')
            .send({ ...goodBody, personaId: 'forger-house' }),
        ),
      );
      expect(results.map((r) => r.status)).toEqual(Array(12).fill(201));
      const ids = results.map((r) => r.body.runId as string);
      expect(new Set(ids).size).toBe(12);
      const numbers = ids.map((id) => Number(id.slice(4))).sort((a, b) => a - b);
      expect(numbers[11]! - numbers[0]!).toBe(11); // consecutive, no gaps
      const rows = await db.select({ id: runs.id }).from(runs);
      expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
      release();
      hold = undefined;
      for (const id of ids) await waitFor(id, 'waiting');
    });
  });

  describe('state transitions', () => {
    const start = async () => {
      const id = (await http().post('/api/projects/client-portal/runs').send(goodBody).expect(201)).body.runId as string;
      await waitFor(id, 'waiting');
      return id;
    };

    it('approve: 200 and running at Dev, with the note; a second approve is 409', async () => {
      const id = await start();
      let release!: () => void;
      hold = { role: 'dev', release: new Promise<void>((r) => (release = r)) };
      const { body } = await http().post(`/api/runs/${id}/approve`).send({ note: 'keep it small' }).expect(200);
      expect(body).toMatchObject({ id, status: 'running', stage: 'Dev', notice: 'Note passed to Dev: keep it small', projectId: 'client-portal' });
      const again = await http().post(`/api/runs/${id}/approve`).send({}).expect(409);
      expect(again.body.message).toBe('This run is running and can no longer be changed.');
      const nodes = await g.graph.read<{ status: string }>(g.teamId, 'MATCH (r:Run {id: $id, teamId: $teamId}) RETURN r.status AS status', { id });
      expect(nodes).toEqual([{ status: 'running' }]);
      release();
      hold = undefined;
      await waitFor(id, 'done');
    });

    it('reject: needs a reason (400) and a waiting run (409)', async () => {
      const id = await start();
      let release!: () => void;
      hold = { role: 'architect', release: new Promise<void>((r) => (release = r)) };
      await http().post(`/api/runs/${id}/reject`).send({ reason: '  ' }).expect(400);
      await http().post(`/api/runs/${id}/reject`).send({}).expect(400);
      const { body } = await http().post(`/api/runs/${id}/reject`).send({ reason: 'Too broad' }).expect(200);
      expect(body).toMatchObject({ status: 'running', stage: 'Architect', notice: 'Sent back to Architect: Too broad' });
      await http().post(`/api/runs/${id}/reject`).send({ reason: 'again' }).expect(409);
      release();
      hold = undefined;
      await waitFor(id, 'waiting');
    });

    it('cancel: waiting or running only', async () => {
      const id = await start();
      const { body } = await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
      expect(body).toMatchObject({ status: 'cancelled', stage: 'Cancelled' });
      expect((await http().post(`/api/runs/${id}/cancel`).send({}).expect(409)).body.message).toBe('This run is cancelled and can no longer be changed.');
      await http().post('/api/runs/run-139/cancel').send({}).expect(409); // done
      await http().post('/api/runs/run-141/cancel').send({}).expect(200); // running
    });

    it('unknown run is 404 on every action', async () => {
      await http().post('/api/runs/run-999/approve').send({}).expect(404);
      await http().post('/api/runs/run-999/reject').send({ reason: 'x' }).expect(404);
      await http().post('/api/runs/run-999/cancel').send({}).expect(404);
    });

    it('two simultaneous approves: exactly one wins', async () => {
      const id = await start();
      const res = await Promise.all([http().post(`/api/runs/${id}/approve`).send({}), http().post(`/api/runs/${id}/approve`).send({})]);
      expect(res.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
    });
  });

  it('is scoped by team: another team sees nothing and cannot touch rows', async () => {
    await db.insert(projects).values({ teamId: 'other-team', id: 'secret', name: 'Secret', repoUrl: 'github.com/x/y', personaId: 'p' });
    await seed(db, 'other-team');
    const list = (await http().get('/api/projects').expect(200)).body as { id: string }[];
    expect(list.some((p) => p.id === 'secret')).toBe(false);
    await http().get('/api/projects/secret/run-setup').expect(404);
    // run-139 exists for both teams under the same id; the other team's copy must stay untouched
    const before = await db.select({ id: runs.id, status: runs.status }).from(runs);
    expect(before.filter((r) => r.id === 'run-139' && r.status === 'done')).toHaveLength(2);
    expect((await http().get('/api/runs/run-139').expect(200)).body.status).toBe('done');
    const otherRows = await db.select().from(runs);
    expect(otherRows.filter((r) => r.teamId === 'other-team')).toHaveLength(4);
  });
});
