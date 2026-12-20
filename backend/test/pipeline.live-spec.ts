import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { SETTINGS_READER, type RoleSetup, type SettingsReader } from '../src/contracts/services.js';
import * as projectsSchema from '../src/projects/projects.schema.js';
import { seed } from '../src/projects/seed.js';
import * as runsSchema from '../src/runs/runs.schema.js';
import * as usageSchema from '../src/usage/usage.schema.js';
import { CurrentTeam } from '../src/session/current-team.js';
import { Neo4jService } from '../src/graph/neo4j.service.js';
import { createTestDatabase, createTestGraph, loadTestEnv, type TestDatabase, type TestGraph } from './db-test-utils.js';

// Live: the whole pipeline on gemini-3.5-flash-lite (about 5 to 8 calls) in a throwaway schema. Run by hand: LIVE_AI=1 npx vitest run --config ./vitest.config.live.ts
const flash = 'gemini-3.5-flash-lite';
const models = [{ id: flash, label: 'Gemini 3.5 Flash-Lite · Google' }];
const roles: RoleSetup[] = (['architect', 'dev', 'qa', 'review'] as const).map((role) => ({ role, label: role, models, defaultModelId: flash, pinnedSkills: ['ponytail', 'security-audit'] }));
const settings: SettingsReader = {
  counts: async () => ({ skills: 2, mcpServers: 0 }),
  runTools: async () => ({ skills: { total: 2, team: 2, project: 0 }, mcpServers: [], needsApproval: [] }),
  personas: async () => [
    {
      id: 'fintech-api',
      name: 'Fintech API',
      summary: 'Formal, concise. REST resources are plural nouns. Errors use RFC 9457 problem details. No floating point for money. TypeScript, NestJS, Zod validation.',
    },
  ],
  roleSetups: async () => roles,
  models: async () => models,
};

describe.skipIf(!process.env.LIVE_AI)('Full pipeline (live Gemini, throwaway schema)', () => {
  let t: TestDatabase;
  let g: TestGraph;
  let pool: Pool;
  let app: INestApplication<App>;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    t = await createTestDatabase('pipeline', { ...projectsSchema, ...runsSchema, ...usageSchema });
    g = createTestGraph('pipeline');
    pool = new Pool({ connectionString: loadTestEnv().DATABASE_URL.replace('-pooler', ''), max: 4, options: `-c search_path=${t.schemaName}` });
    const db: NodePgDatabase = drizzle({ client: pool });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SETTINGS_READER)
      .useValue(settings)
      .overrideProvider(getDrizzleToken())
      .useValue(db)
      .overrideProvider(Neo4jService)
      .useValue({ read: g.graph.read.bind(g.graph), write: g.graph.write.bind(g.graph) })
      .overrideProvider(CurrentTeam)
      .useValue({ teamId: g.teamId, team: { id: g.teamId, name: 'Test team' }, user: { name: 'Diab', role: 'owner' } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    await seed(db, g.teamId);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await g.graph.write(g.teamId, 'MATCH (n {teamId: $teamId}) SET n.testRun = $testRun', { testRun: g.testRun });
    await g.cleanup();
    await pool.end();
    await t.teardown();
  }, 60_000);

  const waitFor = async (id: string, status: string) => {
    const deadline = Date.now() + 150_000;
    for (;;) {
      const run = (await http().get(`/api/runs/${id}`).expect(200)).body;
      if (run.status === status || run.status === 'failed') return run;
      if (Date.now() > deadline) throw new Error(`timeout in ${run.stage}`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  };

  it('runs architect, gate, dev, qa and review', async () => {
    const start = await http()
      .post('/api/projects/billing/runs')
      .send({ request: 'Add a GET /invoices/export endpoint that returns the customer invoices as CSV.', personaId: 'fintech-api', models: { architect: flash, dev: flash, qa: flash, review: flash } })
      .expect(201);
    const id = start.body.runId as string;
    const waiting = await waitFor(id, 'waiting');
    console.log('AT GATE', JSON.stringify({ status: waiting.status, plan: waiting.plan }, null, 1));
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    const end = await waitFor(id, 'done');
    console.log('FINAL', JSON.stringify({ status: end.status, notice: end.notice, stages: end.stages, result: end.result }, null, 1));
    expect(end.status).toBe('done');
  });
});
