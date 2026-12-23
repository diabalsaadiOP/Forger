import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { and, eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { ModelRegistry } from '../src/ai/model-registry.js';
import { PROVIDER_RETRY, type RetryPolicy } from '../src/ai/provider-retry.js';
import { WEB_SEARCH, type WebHit } from '../src/contracts/services.js';
import { SkillLibrary } from '../src/skills/skill-library.service.js';
import { AppModule } from '../src/app.module.js';
import { SETTINGS_READER, type RoleSetup, type SettingsReader } from '../src/contracts/services.js';
import { Neo4jService } from '../src/graph/neo4j.service.js';
import { PipelineService } from '../src/pipeline/pipeline.service.js';
import * as projectsSchema from '../src/projects/projects.schema.js';
import { seed } from '../src/projects/seed.js';
import * as runsSchema from '../src/runs/runs.schema.js';
import * as foundationSchema from '../src/foundation/foundation.schema.js';
import { projectDocs } from '../src/foundation/foundation.schema.js';
import * as settingsSchema from '../src/settings/settings.schema.js';
import * as usageSchema from '../src/usage/usage.schema.js';
import { runs } from '../src/runs/runs.schema.js';
import { SandboxService } from '../src/sandbox/sandbox.service.js';
import { CurrentTeam } from '../src/session/current-team.js';
import { seedFoundation } from './foundation-fixtures.js';
import { createTestDatabase, createTestGraph, loadTestEnv, type TestDatabase, type TestGraph } from './db-test-utils.js';
import { FakeSandboxService } from './fake-sandbox.js';
import { authenticityDraft, goodScreen, happy, patch, plan, qaFail, qaPass, reviewChanges, scriptedModel, waitOrAbort, type Role, type Script } from './scripted-model.js';

// The real AppModule on a throwaway schema, ModelRegistry returning a scripted mock model: no Google calls.
const flash = 'gemini-3.5-flash-lite';
const models = [
  { id: flash, label: 'Gemini 3.5 Flash-Lite · Google' },
  { id: 'gpt', label: 'GPT · OpenAI' },
];
const roles: RoleSetup[] = (['architect', 'dev', 'qa', 'review'] as const).map((role) => ({ role, label: role, models, defaultModelId: flash, pinnedSkills: ['ponytail'] }));
const settingsDouble: SettingsReader = {
  counts: async () => ({ skills: 1, mcpServers: 0 }),
  runTools: async () => ({ skills: { total: 1, team: 1, project: 0 }, mcpServers: [], needsApproval: [] }),
  personas: async () => [{ id: 'enterprise-saas', name: 'Enterprise SaaS', summary: 'Formal tone. Tokens only. No inline styles.' }],
  roleSetups: async () => roles,
  models: async () => models,
};
const body = { request: 'Add a CSV export', personaId: 'enterprise-saas', models: { architect: flash, dev: flash, qa: flash, review: flash } };

describe('Agent pipeline (e2e, scripted model)', () => {
  let t: TestDatabase;
  let g: TestGraph;
  let pool: Pool;
  let db: NodePgDatabase;
  let app: INestApplication<App>;
  let pipeline: PipelineService;
  let graphDown = false;
  let script: Script = happy;
  const mock = scriptedModel(() => script);
  const modelsAsked: string[] = []; // every model id the pipeline asked the registry for
  let strongModelLimited = false; // when set, the strong screen model answers 429 with a 5 minute retry hint (a free-tier rate limit)
  const limitedModel = new MockLanguageModelV4({
    doGenerate: async () => {
      throw new APICallError({ message: 'rate limited', url: 'https://x', requestBodyValues: {}, statusCode: 429, isRetryable: false, responseBody: JSON.stringify({ error: { details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '300s' }] } }) });
    },
  });
  // the web search the Researcher uses: off by default, a test turns it on
  const web = { on: false, hits: [{ title: 'Personal Data Protection Law', url: 'https://example.gov.jo/pdpl', snippet: 'Law no. 24 of 2023.' }] as WebHit[], queries: [] as string[] };
  const webSearch = { available: () => web.on, search: async (q: string) => (web.queries.push(q), web.hits) };
  const retry: RetryPolicy = { scheduleMs: [20, 20, 20], maxTotalWaitMs: 10_000 }; // tiny waits: the real policy waits minutes
  const overloaded = () => new APICallError({ message: 'The model is overloaded. Please try again later. key AIzaSySECRET', url: 'https://x', requestBodyValues: {}, statusCode: 503, isRetryable: false });
  const http = () => request(app.getHttpServer());

  const get = async (id: string) => (await http().get(`/api/runs/${id}`).expect(200)).body;
  const waitFor = async (id: string, status: string) => {
    const deadline = Date.now() + 20_000;
    for (;;) {
      const run = await get(id);
      if (run.status === status) return run;
      if (Date.now() > deadline) throw new Error(`run ${id} stayed ${run.status} (${run.stage}), expected ${status}`);
      await new Promise((r) => setTimeout(r, 40));
    }
  };
  const startRun = async () => (await http().post('/api/projects/client-portal/runs').send(body).expect(201)).body.runId as string;
  /** Start and wait for the gate. */
  const toGate = async () => {
    const id = await startRun();
    await waitFor(id, 'waiting');
    return id;
  };
  const reset = (next: Script = happy) => {
    script = next;
    web.on = false;
    web.queries.length = 0;
    strongModelLimited = false;
    for (const k of Object.keys(mock.calls) as Role[]) mock.calls[k] = 0;
    mock.prompts.length = 0;
    for (const k of Object.keys(mock.toolsOffered) as Role[]) mock.toolsOffered[k].clear();
  };
  const nodes = (kind: string, runId: string) =>
    g.graph.read<{ id: string; title: string; summary: string; kind: string; runId: string; projectId: string }>(
      g.teamId,
      `MATCH (n:${kind} {teamId: $teamId, runId: $runId}) RETURN n.id AS id, n.title AS title, n.summary AS summary, n.kind AS kind, n.runId AS runId, n.projectId AS projectId ORDER BY id`,
      { runId },
    );

  beforeAll(async () => {
    t = await createTestDatabase('pipeline', { ...projectsSchema, ...runsSchema, ...usageSchema, ...foundationSchema, ...settingsSchema });
    g = createTestGraph('pipeline');
    const direct = loadTestEnv().DATABASE_URL.replace('-pooler', '');
    pool = new Pool({ connectionString: direct, max: 6, options: `-c search_path=${t.schemaName}` });
    db = drizzle({ client: pool });
    const graph = {
      read: (...a: Parameters<Neo4jService['read']>) => (graphDown ? Promise.reject(new Error('graph down')) : g.graph.read(...a)),
      write: (...a: Parameters<Neo4jService['write']>) => (graphDown ? Promise.reject(new Error('graph down')) : g.graph.write(...a)),
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ModelRegistry)
      .useValue(Object.assign(new ModelRegistry({ get: () => 'k' } as never), { languageModel: (id: string) => (modelsAsked.push(id), strongModelLimited && id === 'gemini-3-flash-preview' ? limitedModel : mock.model) }))
      .overrideProvider(PROVIDER_RETRY)
      .useValue(retry)
      .overrideProvider(WEB_SEARCH)
      .useValue(webSearch)
      .overrideProvider(SETTINGS_READER)
      .useValue(settingsDouble)
      .overrideProvider(getDrizzleToken())
      .useValue(db)
      .overrideProvider(Neo4jService)
      .useValue(graph)
      .overrideProvider(SandboxService)
      .useValue(new FakeSandboxService()) // sandbox unavailable: every run takes the text-only path covered here (the sandbox path is in pipeline-sandbox.e2e-spec.ts)
      .overrideProvider(CurrentTeam)
      .useValue({ teamId: g.teamId, team: { id: g.teamId, name: 'Test team' }, user: { name: 'Diab', role: 'owner' } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    pipeline = app.get(PipelineService);
    await seed(db, g.teamId);
    await seedFoundation(db, g.teamId, ['client-portal']);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    // the nodes of this unique test team carry no testRun tag by design: tag them, then delete by tag
    await g.graph.write(g.teamId, 'MATCH (n {teamId: $teamId}) SET n.testRun = $testRun', { testRun: g.testRun });
    await g.cleanup();
    await pool.end();
    await t.teardown();
  }, 60_000);

  beforeEach(() => reset());

  it('start returns at once; the Architect plan arrives with persona check, layers, tool calls and graph nodes', async () => {
    reset(async (role, call, signal) => {
      if (role === 'architect' && call === 1) return { toolCall: { query: 'CSV export' } };
      if (role === 'architect') await waitOrAbort(150, signal);
      return happy(role, call, signal);
    });
    const id = await startRun();
    expect(await get(id)).toMatchObject({ status: 'running', stage: 'Architect', branchPushed: false });
    const run = await waitFor(id, 'waiting');
    expect(run.stage).toBe('Approval gate');
    expect(run.stages.map((s: { state: string }) => s.state)).toEqual(['done', 'gate', 'pending', 'pending', 'pending']);
    expect(run.stages[0].meta).toMatch(/^\d+s$/);
    expect(run.plan).toMatchObject({
      model: 'Gemini 3.5 Flash-Lite',
      personaCheck: '2 of 3 rules pass',
      approach: plan.approach,
      changes: plan.changes,
      decision: plan.decision,
      toolCalls: ['graph_search “CSV export”'],
      toolCallTotal: 1,
    });
    expect(run.plan.tokens).toMatch(/tokens$/);
    expect(run.plan.promptLayers.map((l: { kind: string }) => l.kind)).toEqual(['fixed', 'fixed', 'persona', 'persona', 'generated']); // the approved foundation is the fourth layer
    expect(run.plan.promptLayers[1].label).toBe('2 · Architect role');
    expect(run.plan.promptLayers.map((l: { label: string }) => l.label.slice(0, 3))).toEqual(['1 ·', '2 ·', '3 ·', '4 ·', '5 ·']);
    expect(run.plan.promptLayers[3].label).toBe('4 · Project foundation');
    const artifacts = await nodes('Artifact', id);
    expect(artifacts).toEqual([{ id: `${id}-plan`, title: 'Plan: Add a CSV export', summary: plan.approach, kind: 'plan', runId: id, projectId: 'client-portal' }]);
    expect(await nodes('Decision', id)).toEqual([expect.objectContaining({ id: `${id}-decision`, kind: 'decision', title: plan.decision.title, runId: id })]);
    // untrusted data stays in delimited blocks
    expect(mock.prompts[0]).toContain('<request>');
  });

  it('approve drives Dev, QA and Review to done with a filled, honest result', async () => {
    const id = await toGate();
    await http().post(`/api/runs/${id}/approve`).send({ note: 'keep it small' }).expect(200);
    const run = await waitFor(id, 'done');
    expect(run).toMatchObject({ stage: 'Done', branchPushed: false });
    expect(run.notice).toBe('Sandbox unavailable: the sandbox runtime or image is not available. Ran as a text-only proposal.');
    expect(run.stages.every((s: { state: string }) => s.state === 'done')).toBe(true);
    expect(run.stages[1].meta).toBe('Diab');
    expect(run.result.files).toEqual([
      { path: 'src/settings/theme-toggle.tsx', added: 3, removed: 0 },
      { path: 'src/layout.tsx', added: 2, removed: 1 },
    ]);
    expect(run.result).toMatchObject({ sendBacks: 0, qa: { headline: expect.stringMatching(/^Desk check .*no tests were run/) } });
    expect(run.result.minutes).toBeGreaterThanOrEqual(1);
    expect(run.result.review.headline).toContain('Approved with one note');
    expect(JSON.stringify(run.result)).not.toMatch(/tests? pass|pushed/i);
    expect(run.result.graph[0]).toBe('Saved to the knowledge graph: 4 artifacts');
    expect(mock.prompts.some((p) => p.includes('Note from the approver: keep it small'))).toBe(true);
    const artifacts = await nodes('Artifact', id);
    expect(artifacts.map((a) => a.kind).sort()).toEqual(['patch', 'plan', 'review', 'test-report']);
    expect(artifacts.every((a) => a.projectId === 'client-portal' && a.title && a.summary)).toBe(true);
    const runNode = await g.graph.read<{ status: string; title: string }>(g.teamId, 'MATCH (r:Run {id: $id, teamId: $teamId}) RETURN r.status AS status, r.title AS title', { id });
    expect(runNode).toEqual([{ status: 'done', title: 'Add a CSV export' }]);
  });

  it('tokens are counted per run (per agent) and per project, and a project delete removes them', async () => {
    const id = await toGate();
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    await waitFor(id, 'done');
    const runUsage = (await http().get(`/api/runs/${id}/usage`).expect(200)).body;
    // the scripted model reports 100 in + 50 out per call; the Architect also runs the persona check (a second call)
    expect(runUsage.bySource.map((s: { source: string }) => s.source)).toEqual(['foundation', 'architect', 'dev', 'qa', 'review']);
    expect(runUsage.bySource[1]).toMatchObject({ source: 'architect', calls: 2, inputTokens: 200, outputTokens: 100, totalTokens: 300 });
    expect(runUsage.bySource[2]).toMatchObject({ source: 'dev', calls: 1, inputTokens: 100, outputTokens: 50, totalTokens: 150 });
    expect(runUsage.bySource[0]).toMatchObject({ source: 'foundation', calls: 1, totalTokens: 150 }); // the triage that found the approved documents still apply
    expect(runUsage.total).toMatchObject({ calls: 6, inputTokens: 600, outputTokens: 300, totalTokens: 900 });
    const projectUsage = (await http().get('/api/projects/client-portal/usage').expect(200)).body;
    const mine = projectUsage.runs.find((r: { runId: string }) => r.runId === id);
    expect(mine).toMatchObject({ calls: 6, totalTokens: 900 });
    expect(projectUsage.total.totalTokens).toBeGreaterThanOrEqual(900);
    await http().get('/api/projects/nope/usage').expect(404);
  });

  describe('Business, Authenticity and Design workflow', () => {
    // billing and forger start without approved documents in every test (earlier tests approve some)
    beforeEach(async () => {
      await db.delete(projectDocs).where(and(eq(projectDocs.teamId, g.teamId), inArray(projectDocs.projectId, ['billing', 'forger'])));
    });
    const startOn = async (projectId: string) => (await http().post(`/api/projects/${projectId}/runs`).send(body).expect(201)).body.runId as string;
    const act = (id: string, what: 'approve' | 'reject' | 'answers', payload: object = {}) => http().post(`/api/runs/${id}/${what}`).send(payload);
    /** Waits until the run waits at a founder gate of the workflow (not at the plan gate). */
    const atGate = async (id: string, gate: 'answers' | 'review') => {
      const deadline = Date.now() + 15_000;
      for (;;) {
        const run = await get(id);
        if (run.status === 'waiting' && run.foundation?.gate === gate) return run;
        if (run.status === 'failed' || Date.now() > deadline) throw new Error(`run ${id} is ${run.status} (${run.stage}), expected the ${gate} gate`);
        await new Promise((r) => setTimeout(r, 40));
      }
    };

    it('the first run of a project asks the interview, then drafts and waits for each document, then plans', async () => {
      const id = await startOn('billing'); // no approved documents yet
      const asking = await atGate(id, 'answers');
      expect(asking.stage).toBe('Interview questions');
      expect(asking.foundation).toMatchObject({ interview: true, kinds: ['business', 'authenticity', 'design'], step: 'interview' });
      expect(asking.foundation.questions.map((q: { id: string }) => q.id)).toEqual(['q1', 'q2']);
      expect(asking.stages.map((s: { label: string }) => s.label)).toEqual(['Interview', 'Business', 'Authenticity', 'Design', 'Architect', 'Approve plan', 'Dev', 'QA', 'Review']);
      expect(asking.stages[0]).toMatchObject({ state: 'gate' });
      expect(mock.calls.architect).toBe(0);
      await act(id, 'approve').expect(409); // answers first
      await act(id, 'answers', { answers: [{ id: 'q9', text: 'x' }] }).expect(400);

      await act(id, 'answers', { answers: [{ id: 'q1', text: 'Hotel receptionists' }] }).expect(200);
      const business = await atGate(id, 'review');
      expect(business.stage).toBe('Business review');
      expect(business.foundation.draft).toMatchObject({ kind: 'business', title: 'Business documentation' });
      expect(business.foundation.qa).toEqual([{ question: 'Who will use this day to day?', answer: 'Hotel receptionists' }, { question: 'Which languages must it support?', answer: "I don't know." }]);
      expect(mock.prompts.at(-1)).toContain('Hotel receptionists'); // the answer reached the writer
      expect((await http().get('/api/projects/billing/documents').expect(200)).body).toEqual([]); // nothing is the project's document until approved

      await act(id, 'approve').expect(200);
      const auth = await atGate(id, 'review');
      expect(auth.foundation.draft.kind).toBe('authenticity');
      expect(auth.foundation.draft.gate).toMatchObject({ passed: true, average: 2 });
      expect(mock.prompts.at(-1)).toContain('approved_business'); // later documents are written from the approved earlier ones
      expect((await db.select().from(projectsSchema.projects).where(eq(projectsSchema.projects.id, 'billing')))[0]!.personaId).not.toContain('from-authenticity'); // not yet: only the approved document creates it
      await act(id, 'approve').expect(200);
      // the approved Authenticity document becomes the project's persona and default
      expect((await db.select().from(projectsSchema.projects).where(eq(projectsSchema.projects.id, 'billing')))[0]!.personaId).toBe('billing-persona-from-authenticity');
      const personas = (await http().get('/api/projects/billing/settings/personas').expect(200)).body;
      expect(personas.find((p: { id: string }) => p.id === 'billing-persona-from-authenticity')).toMatchObject({ scope: 'project' });
      expect(personas.find((p: { id: string }) => p.id === 'billing-persona-from-authenticity').description).toContain('Always: ALWAYS 1');

      const design = await atGate(id, 'review');
      expect(design.foundation.draft.kind).toBe('design');
      expect(design.foundation.draft.screens.map((x: { name: string }) => x.name)).toEqual(['Check-in', 'Rooms']); // the design is drawn as screens the founder can look at
      const first = design.foundation.draft.screens[0].html as string;
      expect(first).toMatch(/^<!doctype html><html lang="en" dir="ltr">/); // a complete document, styled by the kit from the design tokens
      expect(first).toContain('--primary:#0b6e4f');
      expect(first).toContain('<h1 class="h1">Screen 1</h1>');
      await act(id, 'approve').expect(200);

      const plan = await waitFor(id, 'waiting'); // now the usual Architect plan and approval gate
      expect(plan.stage).toBe('Approval gate');
      expect(plan.plan).toBeTruthy();
      expect(plan.foundation).toMatchObject({ step: 'done', approved: ['business', 'authenticity', 'design'] });
      expect(plan.stages.slice(0, 4).map((s: { state: string }) => s.state)).toEqual(['done', 'done', 'done', 'done']);
      expect(mock.prompts.some((p) => p.includes('<project_foundation>') && p.includes('Approved') === false && p.includes('Product summary'))).toBe(true); // the Architect saw the approved documents
      const docs = (await http().get('/api/projects/billing/documents').expect(200)).body;
      expect(docs.map((d: { kind: string; status: string; version: number }) => [d.kind, d.status, d.version])).toEqual([['business', 'approved', 1], ['authenticity', 'approved', 1], ['design', 'approved', 1]]);

      await act(id, 'approve').expect(200);
      const done = await waitFor(id, 'done');
      expect(done.result).toBeTruthy();
      expect(mock.prompts.filter((p) => p.includes('<project_foundation>')).length).toBeGreaterThanOrEqual(4); // Architect, Dev, QA and Review all got it
      expect(mock.calls).toMatchObject({ triage: 0, interview: 2, business: 1, authenticity: 1, design: 1, screenplan: 1, screen: 2 }); // the interview asked again after the answers, then was sure
    });

    it('sending a draft back with a reason makes the same agent write it again, seeing the old draft and the reason', async () => {
      reset((role, call, s) => (role === 'interview' ? { questions: [] } : happy(role, call, s)));
      const id = await startOn('forger');
      const first = await atGate(id, 'review'); // no questions: straight to the Business draft
      expect(first.foundation.draft.kind).toBe('business');
      expect(first.stages[0]).toMatchObject({ label: 'Interview', state: 'done', meta: '100% sure' });
      await act(id, 'reject', { reason: 'Add the invoicing feature' }).expect(200);
      const second = await atGate(id, 'review');
      expect(second.foundation.draft.kind).toBe('business');
      expect(mock.calls.business).toBe(2);
      const prompt = mock.prompts.at(-1)!;
      expect(prompt).toContain('Add the invoicing feature');
      expect(prompt).toContain('previous_draft');
      await act(id, 'reject', { reason: 'x' }).expect(200);
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
      await pipeline.whenIdle();
    });

    it('an authenticity draft that does not pass gets one round of follow-up questions, then goes to the founder with the failing rules shown', async () => {
      reset((role, call, s) => {
        if (role === 'interview') return { questions: [] };
        if (role === 'authenticity') return authenticityDraft(2, '', call === 1 ? { followUps: [{ text: 'Which law applies to guest data?', why: 'Trust and compliance' }] } : {}); // scores of 2 without evidence are assumptions
        return happy(role, call, s);
      });
      const id = await startOn('forger');
      await atGate(id, 'review');
      await act(id, 'approve').expect(200); // business
      const ask = await atGate(id, 'answers'); // follow-up from the Authenticity gate
      expect(ask.stage).toBe('Authenticity questions');
      expect(ask.foundation).toMatchObject({ step: 'authenticity', followUps: 1 });
      expect(ask.foundation.questions[0].text).toContain('guest data');
      await act(id, 'answers', { answers: [{ id: 'q1', text: 'Jordan data protection law' }] }).expect(200);
      const draft = await atGate(id, 'review');
      expect(draft.foundation.draft.gate).toMatchObject({ passed: false, average: 1 }); // no evidence: assumptions only
      expect(draft.foundation.draft.gate.rules.find((r: { n: number }) => r.n === 1).ok).toBe(true);
      expect(draft.foundation.draft.gate.rules.find((r: { n: number }) => r.n === 2).ok).toBe(false);
      expect(draft.foundation.draft.gate.failing.length).toBeGreaterThan(0);
      expect(mock.calls.authenticity).toBe(2);
      await act(id, 'approve').expect(200); // the founder may still approve: rule 5 is their signature
      await atGate(id, 'review');
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
      await pipeline.whenIdle();
    });

    it('later runs follow triage: a medium change refreshes the design only and replaces that document (version 2)', async () => {
      reset((role, call, s) => (role === 'triage' ? { complexity: 'medium', refresh: ['design'], reason: 'Adds a settings screen' } : happy(role, call, s)));
      const id = await startOn('client-portal'); // has approved documents
      const review = await atGate(id, 'review');
      expect(review.foundation).toMatchObject({ interview: false, kinds: ['design'], step: 'design' });
      expect(review.foundation.reason).toContain('Adds a settings screen');
      expect(review.stages.map((s: { label: string }) => s.label).slice(0, 2)).toEqual(['Design', 'Architect']);
      await act(id, 'approve').expect(200);
      await waitFor(id, 'waiting'); // Architect plan
      const docs = (await http().get('/api/projects/client-portal/documents').expect(200)).body;
      expect(docs.find((d: { kind: string }) => d.kind === 'design')).toMatchObject({ version: 2, status: 'approved' });
      expect(docs.find((d: { kind: string }) => d.kind === 'business')).toMatchObject({ version: 1 });
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('the interview-based persona choice interviews and rewrites Authenticity and the persona, whatever triage says', async () => {
      const res = await http().post('/api/projects/client-portal/runs').send({ ...body, personaId: 'interview' }).expect(201); // approved documents exist: a plain run would skip all this
      const id = res.body.runId as string;
      const asking = await atGate(id, 'answers');
      expect(asking.personaName).toBe('Interview-based');
      expect(asking.foundation).toMatchObject({ interview: true, kinds: ['authenticity'], step: 'interview' });
      expect(asking.foundation.reason).toContain('interview-based persona');
      expect(mock.calls.triage).toBe(0);
      await act(id, 'answers', { answers: [{ id: 'q1', text: 'Front-desk staff' }] }).expect(200);
      const draft = await atGate(id, 'review');
      expect(draft.foundation.draft.kind).toBe('authenticity');
      await act(id, 'approve').expect(200);
      expect((await db.select().from(projectsSchema.projects).where(eq(projectsSchema.projects.id, 'client-portal')))[0]!.personaId).toBe('client-portal-persona-from-authenticity');
      await waitFor(id, 'waiting'); // the plan gate
      const docs = (await http().get('/api/projects/client-portal/documents').expect(200)).body;
      expect(docs.find((d: { kind: string }) => d.kind === 'authenticity').version).toBeGreaterThanOrEqual(2);
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('the knowledge graph is connected: project, runs, documents and what they were based on', async () => {
      reset((role, call, s) => (role === 'interview' ? { confidence: 99, questions: [] } : happy(role, call, s)));
      const rel = async (cypher: string, params: Record<string, unknown> = {}) => g.graph.read<Record<string, unknown>>(g.teamId, cypher, params);
      const first = await startOn('forger');
      for (const kind of ['business', 'authenticity', 'design']) {
        expect((await atGate(first, 'review')).foundation.draft.kind).toBe(kind);
        await act(first, 'approve').expect(200);
      }
      await waitFor(first, 'waiting');
      await http().post(`/api/runs/${first}/cancel`).send({}).expect(200);
      await pipeline.whenIdle();

      // every node hangs off the project
      const inProject = await rel('MATCH (x)-[:IN_PROJECT]->(p:Project {id: $pid, teamId: $teamId}) RETURN labels(x)[0] AS label, x.kind AS kind ORDER BY label, kind', { pid: 'forger' });
      expect(inProject.map((r) => `${String(r.label)}:${String(r.kind)}`)).toEqual(expect.arrayContaining(['Run:run', 'Artifact:business', 'Artifact:authenticity', 'Artifact:design', 'Artifact:plan']));
      // the run produced the documents it got approved, and the documents are based on each other
      const produced = await rel('MATCH (:Run {id: $id, teamId: $teamId})-[:PRODUCED]->(a:Artifact) RETURN a.kind AS kind ORDER BY kind', { id: first });
      expect(produced.map((r) => r.kind)).toEqual(expect.arrayContaining(['authenticity', 'business', 'design', 'plan']));
      const based = await rel('MATCH (a:Artifact {teamId: $teamId})-[:BASED_ON]->(b:Artifact) WHERE a.projectId = $pid RETURN a.kind AS a, b.kind AS b ORDER BY a, b', { pid: 'forger' });
      expect(based.map((r) => `${String(r.a)}>${String(r.b)}`)).toEqual(expect.arrayContaining(['authenticity>business', 'design>authenticity', 'design>business']));

      // a second run follows the first and USED the approved documents
      reset();
      const second = await startOn('forger');
      await waitFor(second, 'waiting');
      const chain = await rel('MATCH (r:Run {id: $b, teamId: $teamId})-[:FOLLOWS]->(p:Run) RETURN p.id AS prev', { b: second });
      expect(chain.map((r) => r.prev)).toEqual([first]);
      const used = await rel('MATCH (:Run {id: $id, teamId: $teamId})-[:USED]->(d:Artifact) RETURN d.kind AS kind ORDER BY kind', { id: second });
      expect(used.map((r) => r.kind)).toEqual(expect.arrayContaining(['authenticity', 'business', 'design'])); // (earlier tests leave their own document nodes in this graph)
      await http().post(`/api/runs/${second}/cancel`).send({}).expect(200);
      expect(await rel('MATCH (x {teamId: $teamId}) WHERE x.projectId = $pid AND NOT (x)--() RETURN count(x) AS isolated', { pid: 'forger' })).toEqual([{ isolated: 0 }]); // nothing floats free
    });

    it('the architect\'s graph search shows where a finding came from', async () => {
      const searched: string[] = [];
      reset((role, call, s) => {
        if (role === 'architect' && call === 1) return { toolCall: { query: 'Add a CSV export' }, finalAnswer: plan };
        return happy(role, call, s);
      });
      const earlier = await toGate(); // a run on client-portal whose plan is now in the graph
      await http().post(`/api/runs/${earlier}/cancel`).send({}).expect(200);
      reset((role, call, s) => {
        if (role === 'architect' && call === 1) return { toolCall: { query: 'CSV' }, finalAnswer: plan };
        return happy(role, call, s);
      });
      const later = await startOn('client-portal');
      await waitFor(later, 'waiting');
      const prompt = mock.prompts.filter((p) => p.includes('graph_results')).at(-1) ?? '';
      searched.push(prompt);
      expect(prompt).toContain('from run');
      await http().post(`/api/runs/${later}/cancel`).send({}).expect(200);
    });

    it('the Design agent can search the web for references when search is on, and its document only cites what the search returned', async () => {
      reset((role, call, s) => {
        if (role === 'interview') return { confidence: 99, questions: [] };
        if (role === 'design') return { toolCall: { query: 'right to left hotel check-in screen patterns' }, tool: 'web_search', finalAnswer: { title: 'Design', markdown: '# Design\n\n## 1 Screen list\n- Check-in\n\n## 8 References\n- [A real pattern](https://example.gov.jo/pdpl)\n- [An invented one](https://invented.example/ui)\n' } };
        return happy(role, call, s);
      });
      web.on = true;
      const id = await startOn('forger');
      for (const kind of ['research', 'business', 'authenticity']) {
        expect((await atGate(id, 'review')).foundation.draft.kind).toBe(kind);
        await act(id, 'approve').expect(200);
      }
      const design = await atGate(id, 'review');
      expect(design.foundation.draft.kind).toBe('design');
      expect(web.queries).toContain('right to left hotel check-in screen patterns');
      const doc = design.foundation.draft.content as string;
      expect(doc).toContain('[A real pattern](https://example.gov.jo/pdpl)');
      expect(doc).not.toContain('invented.example');
      expect(doc).toContain('## Sources');
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('with web search off the Design agent is not offered a search tool', async () => {
      reset((role, call, s) => (role === 'interview' ? { confidence: 99, questions: [] } : happy(role, call, s)));
      const id = await startOn('forger');
      for (const kind of ['business', 'authenticity']) {
        expect((await atGate(id, 'review')).foundation.draft.kind).toBe(kind);
        await act(id, 'approve').expect(200);
      }
      await atGate(id, 'review');
      expect([...mock.toolsOffered.design]).toEqual([]);
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('a request about the look gets a Design stage even when Triage says it is small (run-151: "redesign the app" skipped the design)', async () => {
      reset((role, call, s) => (role === 'triage' ? { complexity: 'small', refresh: [], reason: 'Looks like a tweak.' } : happy(role, call, s)));
      const id = (await http().post('/api/projects/client-portal/runs').send({ ...body, request: 'I want to redesign the app' }).expect(201)).body.runId as string;
      const review = await atGate(id, 'review');
      expect(review.foundation).toMatchObject({ kinds: ['design'], step: 'design', interview: false });
      expect(review.stages.map((s: { label: string }) => s.label).slice(0, 2)).toEqual(['Design', 'Architect']);
      expect(review.foundation.draft.screens?.length).toBeGreaterThan(0); // the screens are there to look at and approve
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('a small change skips the workflow, and a failing triage never blocks a run', async () => {
      const small = await toGate(); // happy triage: small
      expect((await get(small)).foundation).toMatchObject({ kinds: [], step: 'done' });
      expect((await get(small)).stages.map((s: { label: string }) => s.label)).toEqual(['Architect', 'Approve plan', 'Dev', 'QA', 'Review']);
      reset((role, call, s) => {
        if (role === 'triage') throw new Error('triage exploded');
        return happy(role, call, s);
      });
      const id = await toGate();
      expect((await get(id)).foundation).toMatchObject({ kinds: [], step: 'done' });
    });

    it('cancelling while the run waits for answers works and nothing runs afterwards', async () => {
      const id = await startOn('billing');
      await atGate(id, 'answers');
      const cancelled = (await http().post(`/api/runs/${id}/cancel`).send({}).expect(200)).body;
      expect(cancelled.status).toBe('cancelled');
      await pipeline.whenIdle();
      await act(id, 'answers', { answers: [] }).expect(409);
      expect(mock.calls.business).toBe(0);
    });

    it('with web search on, the Researcher runs after the interview, cites only real results, and its report is approved like the others', async () => {
      reset(); // switches web search off again, so turn it on after
      web.on = true;
      const id = await startOn('billing');
      const asking = await atGate(id, 'answers');
      expect(asking.stages.map((x: { label: string }) => x.label).slice(0, 5)).toEqual(['Interview', 'Research', 'Business', 'Authenticity', 'Design']);
      await act(id, 'answers', { answers: [{ id: 'q1', text: 'Hotel receptionists in Amman' }] }).expect(200);
      const research = await atGate(id, 'review');
      expect(research.stage).toBe('Research review');
      expect(research.foundation.draft.kind).toBe('research');
      const report = research.foundation.draft.content as string;
      expect(web.queries).toEqual(['Jordan data protection law hotels']);
      expect(report).toContain('[the law](https://example.gov.jo/pdpl)'); // a real result stays linked
      expect(report).not.toContain('invented.example'); // anything the search did not return is removed
      expect(report).toContain('## Sources\n- [Personal Data Protection Law](https://example.gov.jo/pdpl)');
      expect(mock.calls.business).toBe(0); // the documents wait for the research to be approved
      await act(id, 'approve').expect(200);
      expect((await http().get('/api/projects/billing/documents').expect(200)).body.map((d: { kind: string }) => d.kind)).toEqual(['research']);
      const business = await atGate(id, 'review');
      expect(business.foundation.draft.kind).toBe('business');
      expect(mock.prompts.at(-1)).toContain('approved_research'); // the next documents are written with the findings
      expect(mock.prompts.at(-1)).toContain('example.gov.jo/pdpl');
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('with web search off there is no Researcher and the run says so', async () => {
      const id = await startOn('billing');
      const asking = await atGate(id, 'answers');
      expect(asking.stages.map((x: { label: string }) => x.label)).not.toContain('Research');
      expect(asking.foundation.reason).toContain('Web research is off');
      expect(mock.calls.research).toBe(0);
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('a model error in a foundation agent fails the run naming that agent, with no provider text', async () => {
      reset((role, call, s) => {
        if (role === 'interview') return { questions: [] };
        if (role === 'business') throw new Error('provider exploded: key AIzaSySECRET');
        return happy(role, call, s);
      });
      const run = await waitFor(await startOn('forger'), 'failed');
      expect(run.notice).toMatch(/^The Business agent could not finish/);
      expect(JSON.stringify(run)).not.toMatch(/AIza|SECRET|exploded/);
      expect(run.stages.find((s: { label: string }) => s.label === 'Business')).toMatchObject({ note: { text: 'failed', tone: 'bad' } });
    });

    it('the interview keeps asking until the agent is 90% sure, showing its confidence each round', async () => {
      const confidences = [55, 72, 93];
      reset((role, call, s) => {
        if (role === 'interview') return call <= 2 ? { confidence: confidences[call - 1], understood: `round ${call}`, questions: [{ text: `Question of round ${call}?`, why: 'w' }] } : { confidence: confidences[2], understood: 'clear', questions: [] };
        return happy(role, call, s);
      });
      const id = await startOn('billing');
      const one = await atGate(id, 'answers');
      expect(one.foundation).toMatchObject({ confidence: 55, understood: 'round 1', rounds: 1, step: 'interview' });
      await act(id, 'answers', { answers: [{ id: 'q1', text: 'first answer' }] }).expect(200);
      const two = await atGate(id, 'answers');
      expect(two.foundation).toMatchObject({ confidence: 72, rounds: 2, step: 'interview' });
      expect(two.foundation.questions[0].text).toBe('Question of round 2?');
      expect(two.foundation.qa).toEqual([{ question: 'Question of round 1?', answer: 'first answer' }]); // answers accumulate
      expect(mock.prompts.at(-1)).toContain('first answer'); // the agent read them before asking again
      await act(id, 'answers', { answers: [{ id: 'q1', text: 'second answer' }] }).expect(200);
      const business = await atGate(id, 'review'); // 93 % sure: the interview ended by itself
      expect(business.foundation.draft.kind).toBe('business');
      expect(business.foundation).toMatchObject({ confidence: 93, step: 'business' });
      expect(business.stages[0]).toMatchObject({ label: 'Interview', state: 'done', meta: '93% sure' });
      expect(mock.calls.interview).toBe(3);
      expect(mock.prompts.filter((p) => p.includes('second answer')).length).toBeGreaterThan(0);
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('the founder can continue to the next step at any round, without reaching 90%', async () => {
      reset((role, call, s) => (role === 'interview' ? { confidence: 40, understood: 'unclear', questions: [{ text: 'Q?', why: 'w' }] } : happy(role, call, s)));
      const id = await startOn('billing');
      await atGate(id, 'answers');
      await act(id, 'answers', { answers: [], done: true }).expect(200);
      const business = await atGate(id, 'review');
      expect(business.stages[0]).toMatchObject({ label: 'Interview', state: 'done', meta: 'continued at 40%' });
      expect(mock.calls.interview).toBe(1); // it did not ask again
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('a model that never reaches 90% is stopped after the round limit', async () => {
      reset((role, call, s) => (role === 'interview' ? { confidence: 30, understood: 'never sure', questions: [{ text: `Q${call}?`, why: 'w' }] } : happy(role, call, s)));
      const id = await startOn('billing');
      for (let round = 1; round <= 7; round++) {
        await atGate(id, 'answers');
        await act(id, 'answers', { answers: [{ id: 'q1', text: `a${round}` }] }).expect(200);
      }
      const business = await atGate(id, 'review'); // the 8th round ends the interview
      expect(business.stages[0]).toMatchObject({ label: 'Interview', state: 'done', meta: '30% sure' });
      expect(mock.calls.interview).toBe(8);
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('the approved design keeps its screens with the project, and the document view returns them', async () => {
      reset((role, call, s) => (role === 'interview' ? { confidence: 99, questions: [] } : happy(role, call, s)));
      const id = await startOn('forger');
      for (const kind of ['business', 'authenticity']) {
        const g = await atGate(id, 'review');
        expect(g.foundation.draft.kind).toBe(kind);
        await act(id, 'approve').expect(200);
      }
      await atGate(id, 'review');
      await act(id, 'approve').expect(200);
      const list = (await http().get('/api/projects/forger/documents').expect(200)).body;
      const design = list.find((d: { kind: string }) => d.kind === 'design');
      expect(design).toMatchObject({ screenCount: 2, version: 1 });
      expect(design).not.toHaveProperty('screens'); // the list stays light
      const one = (await http().get(`/api/projects/forger/documents/${design.id}`).expect(200)).body;
      expect(one.screens.map((x: { name: string }) => x.name)).toEqual(['Check-in', 'Rooms']);
      await waitFor(id, 'waiting');
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('a thin screen is drawn again with the reasons, a screen that stays too thin is dropped, and the good ones are kept', async () => {
      const thin = { html: '<div><p>Hello</p></div>' };
      reset((role, call, s) => {
        if (role === 'interview') return { confidence: 99, questions: [] };
        if (role === 'screen') return call === 1 ? thin : goodScreen(`Retried ${call}`); // the first drawing is thin; its retry (and every later screen) is good
        return happy(role, call, s);
      });
      const id = await startOn('forger');
      for (const kind of ['business', 'authenticity']) {
        await atGate(id, 'review');
        await act(id, 'approve').expect(200);
        expect(kind).toBeTruthy();
      }
      const design = await atGate(id, 'review');
      expect(design.foundation.draft.screens).toHaveLength(2);
      expect(mock.calls.screen).toBe(3); // screen 1 twice, screen 2 once
      expect(mock.prompts.filter((p) => p.includes('was refused') && p.includes('too thin'))).toHaveLength(1); // the retry was told why
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('when every screen stays too thin the design still goes to review, flagged, and nothing thin is shown', async () => {
      reset((role, call, s) => {
        if (role === 'interview') return { confidence: 99, questions: [] };
        if (role === 'screen') return { html: '<div><p>Hello</p></div>' };
        return happy(role, call, s);
      });
      const id = await startOn('forger');
      for (let n = 0; n < 2; n++) {
        await atGate(id, 'review');
        await act(id, 'approve').expect(200);
      }
      const design = await atGate(id, 'review');
      expect(design.foundation.draft).toMatchObject({ kind: 'design', screensFailed: true });
      expect(design.foundation.draft).not.toHaveProperty('screens');
      expect(mock.calls.screen).toBe(4); // each of the 2 planned screens was drawn twice
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('the design tokens are validated before they style anything: unreadable colors are corrected in the screens', async () => {
      reset((role, call, s) => {
        if (role === 'interview') return { confidence: 99, questions: [] };
        if (role === 'design') return { title: 'Design', markdown: '# Design\n\n## 1 Screen list\n- Check-in\n\n## 3 Style guide\nPale.\n', tokens: { direction: 'rtl', lang: 'ar', colors: { bg: '#ffffff', surface: '#ffffff', text: '#cccccc', muted: '#dddddd', primary: '#ffeb3b', onPrimary: '#ffffff' } } };
        return happy(role, call, s);
      });
      const id = await startOn('forger');
      for (let n = 0; n < 2; n++) {
        await atGate(id, 'review');
        await act(id, 'approve').expect(200);
      }
      const html = (await atGate(id, 'review')).foundation.draft.screens[0].html as string;
      expect(html).toContain('<html lang="ar" dir="rtl">');
      expect(html).not.toContain('--text:#cccccc'); // pale text on white was darkened
      expect(html).not.toContain('--muted:#dddddd');
      expect(html).not.toContain('--on-primary:#ffffff'); // white on yellow was replaced
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('when the strong screen model is rate limited the screens are drawn by the run\'s own model at once, without waiting minutes', async () => {
      reset((role, call, s) => (role === 'interview' ? { confidence: 99, questions: [] } : happy(role, call, s)));
      strongModelLimited = true;
      const started = Date.now();
      const id = await startOn('forger');
      for (let n = 0; n < 2; n++) {
        await atGate(id, 'review');
        await act(id, 'approve').expect(200);
      }
      const design = await atGate(id, 'review');
      expect(design.foundation.draft.screens).toHaveLength(2); // drawn anyway, by the fallback
      expect(design.foundation.draft).not.toHaveProperty('screensFailed');
      expect(Date.now() - started).toBeLessThan(15_000); // no 300 s wait
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('the screens are drawn by the strongest connected model, whatever the run chose', async () => {
      modelsAsked.length = 0;
      reset((role, call, s) => (role === 'interview' ? { confidence: 99, questions: [] } : happy(role, call, s)));
      const id = await startOn('forger');
      for (let n = 0; n < 2; n++) {
        await atGate(id, 'review');
        await act(id, 'approve').expect(200);
      }
      await atGate(id, 'review');
      expect(modelsAsked).toContain('gemini-3-flash-preview');
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('each stage can use its own model, chosen on the run while it waits: the next time that stage runs it asks for that model', async () => {
      modelsAsked.length = 0;
      reset((role, call, s) => (role === 'interview' ? { confidence: 99, questions: [] } : happy(role, call, s)));
      const id = await startOn('forger');
      await atGate(id, 'review'); // Business is waiting for approval
      const put = (stage: string, model: string) => http().put(`/api/runs/${id}/stage-models/${stage}`).send({ model });
      await put('gpt-nope', 'openai/gpt-oss-20b').expect(400); // not a stage
      await put('design', 'gpt').expect(400); // not a connected model
      const changed = await put('design', 'openai/gpt-oss-20b').expect(200);
      expect(changed.body.stageModels).toMatchObject({ design: 'openai/gpt-oss-20b', business: 'gemini-3.5-flash-lite' });
      expect(modelsAsked).not.toContain('openai/gpt-oss-20b'); // nothing asked for it yet
      await act(id, 'approve').expect(200);
      await atGate(id, 'review');
      await act(id, 'approve').expect(200);
      await atGate(id, 'review'); // Design
      expect(modelsAsked).toContain('openai/gpt-oss-20b');
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('the Design agents are guided by the bundled design skills the team enabled, and switching one off in the Skills tab stops it', async () => {
      await app.get(SkillLibrary).register(g.teamId); // what the backend does at startup (skipped under test)
      const skills = (await http().get('/api/projects/forger/settings/skills').expect(200)).body as { id: string; name: string; enabled?: boolean; detail?: string }[];
      expect(skills.find((x) => x.name === 'refactoring-ui')).toMatchObject({ id: 'skill-refactoring-ui', enabled: true, detail: 'Design' });
      expect(skills.find((x) => x.name === 'apple-design-system')).toMatchObject({ enabled: false }); // style specific: off until chosen

      const toDesign = async () => {
        reset((role, call, s) => (role === 'interview' ? { confidence: 99, questions: [] } : happy(role, call, s)));
        const id = await startOn('forger');
        for (let n = 0; n < 2; n++) {
          await atGate(id, 'review');
          await act(id, 'approve').expect(200);
        }
        const design = await atGate(id, 'review');
        await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
        await pipeline.whenIdle();
        return design;
      };
      const roleOf = (p: string) => (p.includes('Role: Design.') ? 'design' : p.includes('Role: Screen planner.') ? 'plan' : p.includes('Role: Screen.') ? 'screen' : '');

      const on = await toDesign();
      const prompts = mock.prompts.filter((p) => roleOf(p));
      const designPrompt = prompts.find((p) => roleOf(p) === 'design')!;
      const screenPrompt = prompts.find((p) => roleOf(p) === 'screen')!;
      expect(designPrompt).toContain('<design_skills>');
      expect(designPrompt).toContain('### refactoring-ui');
      expect(designPrompt).toContain('### web-typography');
      expect(designPrompt).not.toContain('### apple-design-system');
      expect(designPrompt).not.toContain('### brand-guidelines'); // a generic template: off by default
      expect(screenPrompt).toContain('### refactoring-ui'); // the screens get the ones that apply to the component kit
      expect(screenPrompt).not.toContain('### web-typography');
      expect(on.foundation.draft.skills).toEqual(expect.arrayContaining(['refactoring-ui', 'web-typography', 'frontend-design']));

      // the user switches two of them off in the Skills tab
      for (const name of ['refactoring-ui', 'web-typography']) await http().post(`/api/projects/forger/skills/skill-${name}`).send({ enabled: false }).expect(200);
      mock.prompts.length = 0;
      await db.delete(projectDocs).where(and(eq(projectDocs.teamId, g.teamId), eq(projectDocs.projectId, 'forger'))); // the first run approved two documents: start the workflow again
      const off = await toDesign();
      const designOff = mock.prompts.find((p) => roleOf(p) === 'design')!;
      expect(designOff).toContain('### ux-heuristics'); // the others still guide it
      expect(designOff).not.toContain('### refactoring-ui');
      expect(designOff).not.toContain('### web-typography');
      expect(off.foundation.draft.skills).not.toContain('refactoring-ui');
      for (const name of ['refactoring-ui', 'web-typography']) await http().post(`/api/projects/forger/skills/skill-${name}`).send({ enabled: true }).expect(200);
    });

    it('screens drawn with scripts, handlers or external loads are made inert before anyone sees them', async () => {
      reset((role, call, s) => {
        if (role === 'interview') return { confidence: 99, questions: [] };
        if (role === 'screen') return goodScreen('Check-in', '<h2 class="h2" onclick="x()">More</h2><script>fetch("https://evil.example")</script><img src="https://evil.example/p.png"><a href="javascript:alert(1)">go on</a>');
        return happy(role, call, s);
      });
      const id = await startOn('forger');
      await atGate(id, 'review');
      await act(id, 'approve').expect(200);
      await atGate(id, 'review');
      await act(id, 'approve').expect(200);
      const design = await atGate(id, 'review');
      const html = design.foundation.draft.screens[0].html as string;
      expect(html).toContain('Check-in');
      for (const bad of ['<script', 'onclick', 'evil.example', 'javascript:']) expect(html).not.toContain(bad);
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('when the screens cannot be drawn the design still goes to review, flagged, and sending it back tries again', async () => {
      let drawn = 0;
      reset((role, call, s) => {
        if (role === 'interview') return { confidence: 99, questions: [] };
        if (role === 'screenplan' && ++drawn === 1) throw new Error('unusable answer');
        return happy(role, call, s);
      });
      const id = await startOn('forger');
      await atGate(id, 'review');
      await act(id, 'approve').expect(200);
      await atGate(id, 'review');
      await act(id, 'approve').expect(200);
      const first = await atGate(id, 'review');
      expect(first.foundation.draft).toMatchObject({ kind: 'design', screensFailed: true });
      expect(first.foundation.draft).not.toHaveProperty('screens');
      await act(id, 'reject', { reason: 'Draw the screens' }).expect(200);
      const second = await atGate(id, 'review');
      expect(second.foundation.draft.screens).toHaveLength(2);
      expect(second.foundation.draft).not.toHaveProperty('screensFailed');
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    describe('resuming a run', () => {
    const approveToDev = async () => {
      const id = await toGate();
      await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
      return id;
    };

    it('a run that failed in Dev continues from Dev with the approved plan, in the same run', async () => {
      let dev = 0;
      reset((role, call, s) => {
        if (role === 'dev' && ++dev === 1) throw new Error('provider exploded');
        return happy(role, call, s);
      });
      const id = await approveToDev();
      const failed = await waitFor(id, 'failed');
      expect(failed.stages.find((s: { label: string }) => s.label === 'Dev')).toMatchObject({ note: { text: 'failed' } });
      const architectCalls = mock.calls.architect;
      const resumed = (await http().post(`/api/runs/${id}/resume`).send({}).expect(200)).body;
      expect(resumed).toMatchObject({ id, status: 'running', stage: 'Dev', notice: 'Resumed: Dev starts again from the approved plan.' });
      const done = await waitFor(id, 'done');
      expect(done.result).toBeTruthy();
      expect(mock.calls.architect).toBe(architectCalls); // the plan was not made again
      expect(dev).toBe(2);
      await http().post(`/api/runs/${id}/resume`).send({}).expect(409); // a finished run cannot be resumed
    });

    it('a run that failed in a foundation agent continues from that agent, keeping the interview answers', async () => {
      let business = 0;
      reset((role, call, s) => {
        if (role === 'interview') return call === 1 ? { confidence: 50, questions: [{ text: 'Who?', why: 'w' }] } : { confidence: 95, questions: [] };
        if (role === 'business' && ++business === 1) throw new Error('unusable');
        return happy(role, call, s);
      });
      const id = await startOn('billing');
      await atGate(id, 'answers');
      await act(id, 'answers', { answers: [{ id: 'q1', text: 'receptionists' }] }).expect(200);
      const failed = await waitFor(id, 'failed');
      expect(failed.notice).toMatch(/^The Business agent could not finish/);
      const resumed = (await http().post(`/api/runs/${id}/resume`).send({}).expect(200)).body;
      expect(resumed).toMatchObject({ status: 'running', stage: 'Business' });
      const review = await atGate(id, 'review');
      expect(review.foundation.draft.kind).toBe('business');
      expect(review.foundation.qa).toEqual([{ question: 'Who?', answer: 'receptionists' }]); // nothing asked twice
      expect(mock.calls.interview).toBe(2);
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });

    it('a cancelled run waiting for answers comes back to the same questions, and one cancelled at the plan gate to the plan gate', async () => {
      const asking = await startOn('billing');
      const gate = await atGate(asking, 'answers');
      await http().post(`/api/runs/${asking}/cancel`).send({}).expect(200);
      await pipeline.whenIdle();
      const callsBefore = mock.calls.interview;
      const back = (await http().post(`/api/runs/${asking}/resume`).send({}).expect(200)).body;
      expect(back).toMatchObject({ status: 'waiting', stage: 'Interview questions' });
      expect(back.foundation.questions).toEqual(gate.foundation.questions);
      expect(mock.calls.interview).toBe(callsBefore); // no model call: it just waits again
      await act(asking, 'answers', { answers: [], done: true }).expect(200); // and it works from there
      await atGate(asking, 'review');
      await http().post(`/api/runs/${asking}/cancel`).send({}).expect(200);

      const planned = await toGate();
      await http().post(`/api/runs/${planned}/cancel`).send({}).expect(200);
      const planBack = (await http().post(`/api/runs/${planned}/resume`).send({}).expect(200)).body;
      expect(planBack).toMatchObject({ status: 'waiting', stage: 'Approval gate' });
      expect(planBack.plan).toBeTruthy();
      expect(mock.calls.dev).toBe(0); // it did not start Dev by itself
      await http().post(`/api/runs/${planned}/approve`).send({}).expect(200);
      await waitFor(planned, 'done');
    });

    it('a run that was working when the server restarted can be resumed', async () => {
      const id = await toGate();
      await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
      await waitFor(id, 'done');
      await db.insert(runs).values({ teamId: g.teamId, id: 'run-resumable', projectId: 'client-portal', request: 'Add a thing', status: 'running', stage: 'Architect', branch: 'forger/run-resumable', personaName: 'p', startedBy: 'u', startedAt: new Date(), stages: [{ label: 'Architect', state: 'current', meta: 'running' }, { label: 'Approve plan', state: 'pending' }, { label: 'Dev', state: 'pending' }, { label: 'QA', state: 'pending' }, { label: 'Review', state: 'pending' }], models: { architect: 'gemini-3.5-flash-lite', dev: 'gemini-3.5-flash-lite', qa: 'gemini-3.5-flash-lite', review: 'gemini-3.5-flash-lite' }, artifacts: { personaId: 'enterprise-saas', workMs: 0, senders: [], graphSaved: [] } });
      await pipeline.recoverInterrupted();
      const failed = await get('run-resumable');
      expect(failed).toMatchObject({ status: 'failed' });
      expect(failed.notice).toContain('Resume it to continue');
      await http().post('/api/runs/run-resumable/resume').send({}).expect(200);
      const gateRun = await waitFor('run-resumable', 'waiting');
      expect(gateRun.plan).toBeTruthy(); // the Architect ran again and the run is at its approval gate
    });

    it('two resumes at once: one 200, one 409', async () => {
      reset((role, call, s) => {
        if (role === 'architect') throw new Error('boom');
        return happy(role, call, s);
      });
      const id = await startOn('client-portal');
      await waitFor(id, 'failed');
      reset();
      const [a, b] = await Promise.all([http().post(`/api/runs/${id}/resume`).send({}), http().post(`/api/runs/${id}/resume`).send({})]);
      expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 409]);
      await waitFor(id, 'waiting');
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    });
    });
  });

  it('only the Architect and Review are offered graph_search; Dev and QA are not', async () => {
    const id = await toGate();
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    await waitFor(id, 'done');
    expect([...mock.toolsOffered.architect]).toContain('graph_search');
    expect([...mock.toolsOffered.review]).toEqual(['graph_search']);
    expect([...mock.toolsOffered.dev]).toEqual([]);
    expect([...mock.toolsOffered.qa]).toEqual([]);
  });

  it('a failing QA sends work back once, then succeeds (Dev shows 2 attempts, QA the note)', async () => {
    reset((role, call, s) => (role === 'qa' && call === 1 ? qaFail : happy(role, call, s)));
    const id = await toGate();
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    const run = await waitFor(id, 'done');
    expect(mock.calls.dev).toBe(2);
    expect(run.result.sendBacks).toBe(1);
    expect(run.result.qa.detail).toContain('Passed on attempt 2 after 1 send-back');
    expect(run.stages[2]).toMatchObject({ label: 'Dev', meta: '2 attempts' });
    expect(run.stages[3].note).toEqual({ text: 'sent back once', tone: 'warn' });
    // the second Dev prompt carries the QA feedback and the previous patch
    const devPrompt = mock.prompts.filter((p) => p.includes('Role: Dev.'))[1]!;
    expect(devPrompt).toContain('null check missing');
    expect(devPrompt).toContain('previous_patch');
  });

  it('Review can send work back too', async () => {
    reset((role, call, s) => (role === 'review' && call === 1 ? reviewChanges : happy(role, call, s)));
    const id = await toGate();
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    const run = await waitFor(id, 'done');
    expect(mock.calls.dev).toBe(2);
    expect(run.stages[4].note).toEqual({ text: 'sent back once', tone: 'warn' });
    expect(run.stages[3].note).toBeUndefined();
  });

  it('a QA that keeps failing ends failed after 2 send-backs with a clear notice', async () => {
    reset((role, call, s) => (role === 'qa' ? qaFail : happy(role, call, s)));
    const id = await toGate();
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    const run = await waitFor(id, 'failed');
    expect(mock.calls.dev).toBe(3);
    expect(run.stage).toBe('Failed');
    expect(run.notice).toBe('QA still failing after 2 send-backs (3 attempts): needs a human.');
    expect(run.stages.find((s: { label: string }) => s.label === 'QA').note).toEqual({ text: 'failed', tone: 'bad' });
    expect(run).not.toHaveProperty('result');
  });

  it('reject runs the Architect again with the reason and the previous plan', async () => {
    const id = await toGate();
    const res = await http().post(`/api/runs/${id}/reject`).send({ reason: 'Too broad, drop the layout change' }).expect(200);
    expect(res.body).toMatchObject({ status: 'running', stage: 'Architect', notice: 'Sent back to Architect: Too broad, drop the layout change' });
    const run = await waitFor(id, 'waiting');
    expect(run.notice).toBeUndefined();
    expect(mock.calls.architect).toBe(2);
    const second = mock.prompts.filter((p) => p.includes('Role: Architect.'))[1]!;
    expect(second).toContain('Too broad, drop the layout change');
    expect(second).toContain('previous_plan');
    expect(second).toContain('ThemeToggle');
  });

  it('cancel during a running stage aborts the model call and the worker never overwrites it', async () => {
    let aborted = false;
    reset(async (role, call, signal) => {
      if (role === 'dev') {
        await waitOrAbort(60_000, signal).catch((e) => {
          aborted = true;
          throw e;
        });
      }
      return happy(role, call, signal);
    });
    const id = await toGate();
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    for (let i = 0; i < 100 && mock.calls.dev === 0; i++) await new Promise((r) => setTimeout(r, 20));
    expect(mock.calls.dev).toBe(1);
    const res = await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    expect(res.body).toMatchObject({ status: 'cancelled', stage: 'Cancelled' });
    await pipeline.whenIdle();
    expect(aborted).toBe(true);
    const run = await get(id);
    expect(run).toMatchObject({ status: 'cancelled', stage: 'Cancelled' });
    expect(run).not.toHaveProperty('result');
    expect(mock.calls.qa).toBe(0);
  });

  it('cancel works while waiting at the gate', async () => {
    const id = await toGate();
    await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
    expect((await get(id)).status).toBe('cancelled');
  });

  it('a model error ends the run failed with a safe notice and the stage marked', async () => {
    reset((role, call, s) => {
      if (role === 'dev') throw new Error('provider exploded: key AIzaSySECRET123 at https://internal.example');
      return happy(role, call, s);
    });
    const id = await toGate();
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    const run = await waitFor(id, 'failed');
    expect(run.stage).toBe('Failed');
    expect(run.notice).toMatch(/^The Dev agent could not finish/);
    expect(JSON.stringify(run)).not.toMatch(/AIza|SECRET|exploded|internal\.example/);
    expect(run.stages[2]).toMatchObject({ label: 'Dev', state: 'done', note: { text: 'failed', tone: 'bad' } });
  });

  it('a Gemini overload is waited out: the run shows it is waiting, then carries on and finishes', async () => {
    let failures = 0;
    const notices: string[] = [];
    reset((role, call, s) => {
      if (role === 'dev' && failures < 2) {
        failures++;
        throw overloaded();
      }
      return happy(role, call, s);
    });
    const id = await toGate();
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    for (let i = 0; i < 400; i++) {
      const run = await get(id);
      if (run.notice) notices.push(run.notice);
      if (run.status === 'done') break;
      await new Promise((r) => setTimeout(r, 5));
    }
    const run = await waitFor(id, 'done');
    expect(failures).toBe(2);
    expect(notices.some((n) => /^Gemini is busy\. Waiting \d+ s before trying again \(retry \d of 3\)/.test(n))).toBe(true);
    expect(run.notice ?? '').not.toMatch(/Gemini is busy/); // the wait notice is gone once the call works
  });

  it('an overload that outlasts the retries fails the run with a clear notice and no provider text', async () => {
    reset((role, call, s) => {
      if (role === 'dev') throw overloaded();
      return happy(role, call, s);
    });
    const id = await toGate();
    await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
    const run = await waitFor(id, 'failed');
    expect(mock.calls.dev).toBe(4); // the first try and three retries
    expect(run.notice).toMatch(/^Gemini stayed overloaded .* the Dev agent was stopped\. Try again in a few minutes\.$/);
    expect(JSON.stringify(run)).not.toMatch(/AIza|SECRET|overloaded\. Please/);
  });

  it('an exhausted quota fails at once without waiting', async () => {
    reset((role, call, s) => {
      if (role === 'architect') throw new APICallError({ message: 'quota', url: 'https://x', requestBodyValues: {}, statusCode: 429, isRetryable: false, responseBody: '{"error":{"message":"exceeded your current quota"}}' });
      return happy(role, call, s);
    });
    const run = await waitFor(await startRun(), 'failed');
    expect(mock.calls.architect).toBe(1);
    expect(run.notice).toMatch(/quota for this key/);
  });

  it('cancel during an overload wait stops it at once and nothing is retried', async () => {
    const saved = { ...retry };
    retry.scheduleMs = [30_000];
    retry.maxTotalWaitMs = 120_000;
    try {
      reset((role, call, s) => {
        if (role === 'dev') throw overloaded();
        return happy(role, call, s);
      });
      const id = await toGate();
      await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
      for (let i = 0; i < 200 && !/Gemini is busy/.test((await get(id)).notice ?? ''); i++) await new Promise((r) => setTimeout(r, 20));
      await http().post(`/api/runs/${id}/cancel`).send({}).expect(200);
      const started = Date.now();
      await pipeline.whenIdle();
      expect(Date.now() - started).toBeLessThan(3000);
      expect(mock.calls.dev).toBe(1);
      expect(await get(id)).toMatchObject({ status: 'cancelled' });
    } finally {
      Object.assign(retry, saved);
    }
  });

  it('an Architect error fails the run too', async () => {
    reset((role, call, s) => {
      if (role === 'architect') throw new Error('boom');
      return happy(role, call, s);
    });
    const run = await waitFor(await startRun(), 'failed');
    expect(run.notice).toMatch(/^The Architect agent could not finish/);
    expect(run).not.toHaveProperty('plan');
  });

  it('an unconnected model is a 400 and nothing is created', async () => {
    const before = await db.select({ id: runs.id }).from(runs);
    const res = await http()
      .post('/api/projects/client-portal/runs')
      .send({ ...body, models: { ...body.models, dev: 'gpt' } })
      .expect(400);
    expect(res.body.message).toContain('not connected');
    expect(await db.select({ id: runs.id }).from(runs)).toHaveLength(before.length);
  });

  it('approving while the Architect is still running is 409', async () => {
    reset(async (role, call, signal) => {
      if (role === 'architect') await waitOrAbort(300, signal);
      return happy(role, call, signal);
    });
    const id = await startRun();
    const res = await http().post(`/api/runs/${id}/approve`).send({}).expect(409);
    expect(res.body.message).toBe('This run is running and can no longer be changed.');
    await waitFor(id, 'waiting');
  });

  it('two simultaneous approves: one 200, one 409, and Dev runs once', async () => {
    const id = await toGate();
    const res = await Promise.all([http().post(`/api/runs/${id}/approve`).send({}), http().post(`/api/runs/${id}/approve`).send({})]);
    expect(res.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
    await waitFor(id, 'done');
    expect(mock.calls.dev).toBe(1);
  });

  it('restart recovery fails runs left running with no worker, and leaves others alone', async () => {
    const waiting = await toGate();
    const [row] = await db.select().from(runs).where(eq(runs.id, waiting));
    const orphan = 'run-orphan';
    await db.insert(runs).values({ ...row!, id: orphan, status: 'running', stage: 'QA', stages: [...row!.stages.slice(0, 3), { label: 'QA', state: 'current', meta: 'running' }, row!.stages[4]!] });
    expect(await pipeline.recoverInterrupted()).toBeGreaterThanOrEqual(1);
    const run = await get(orphan);
    expect(run).toMatchObject({ status: 'failed', stage: 'Failed', notice: expect.stringContaining('The server restarted while this run was in progress.') });
    expect((await get(waiting)).status).toBe('waiting');
    expect((await get('run-141')).status).toBe('running'); // a seeded demo run has no stored models: not ours to recover
    expect(await pipeline.recoverInterrupted()).toBe(0); // nothing left to recover
  });

  it('a graph outage never fails a run and result.graph says so', async () => {
    graphDown = true;
    try {
      const id = await toGate();
      await http().post(`/api/runs/${id}/approve`).send({}).expect(200);
      const run = await waitFor(id, 'done');
      expect(run.result.graph).toEqual(['The knowledge graph was unavailable: nothing from this run was saved']);
    } finally {
      graphDown = false;
    }
  });

  it('seeded runs without artifacts still render and can be approved from their stored plan', async () => {
    const seeded = await get('run-142');
    expect(seeded).toMatchObject({ status: 'waiting', branchPushed: false });
    await http().post('/api/runs/run-142/approve').send({}).expect(200);
    const run = await waitFor('run-142', 'done');
    expect(run.result.files).toHaveLength(patch.files.length);
    expect(qaPass.testsRun).toBe(false);
  });
});
