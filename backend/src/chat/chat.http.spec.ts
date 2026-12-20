// DB-backed HTTP tests: the real AppModule, Postgres in a throwaway test_chat_* schema, Neo4j nodes tagged with testRun,
// PROJECT_VIEW and SETTINGS_READER as test doubles (the Projects and Settings modules are built by other agents).
import { request as httpRequest, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Global, Module, type INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { PROJECT_VIEW, SETTINGS_READER, type ProjectView, type RoleSetup } from '../contracts/services.js';
import { ModelRegistry } from '../ai/model-registry.js';
import { Neo4jService } from '../graph/neo4j.service.js';
import { CurrentTeam } from '../session/current-team.js';
import { createTestDatabase, createTestGraph, type TestDatabase, type TestGraph } from '../../test/db-test-utils.js';
import { CannedReplyGenerator, cannedReply } from './canned-reply.generator.js';
import * as schema from './chat.schema.js';
import { conversations, messages } from './chat.schema.js';
import { REPLY_GENERATOR } from './reply-generator.js';
import { seed } from './seed.js';

const models = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite · Google' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (preview) · Google' },
  { id: 'claude-opus', label: 'Claude Opus · Anthropic' },
];
const OPUS = 'gemini-3.5-flash-lite';
const SONNET = 'gemini-3-flash-preview';
const role = (r: RoleSetup['role'], label: string, defaultModelId: string): RoleSetup => ({ role: r, label, models, defaultModelId, pinnedSkills: [] });
const roleSetups = [
  role('architect', '1 · Architect', 'claude-opus'),
  role('dev', '2 · Dev', SONNET),
  role('qa', '3 · QA', SONNET),
  role('review', '4 · Review', SONNET),
];
const projectView: ProjectView = {
  id: 'client-portal',
  name: 'Client Portal',
  repoUrl: 'https://github.com/optimum/client-portal',
  persona: { id: 'p1', name: 'Fullstack' },
  skillCount: 7,
  mcpCount: 2,
  status: 'idle',
  repoTokenSet: false,
};

@Global()
@Module({
  providers: [
    { provide: PROJECT_VIEW, useValue: { get: async (_t: string, id: string) => (id === 'client-portal' ? projectView : null) } },
    { provide: SETTINGS_READER, useValue: { roleSetups: async () => roleSetups, models: async () => models, personas: async () => [{ id: 'p1', name: 'Fullstack', summary: 'Ships features end to end.' }] } },
  ],
  exports: [PROJECT_VIEW, SETTINGS_READER],
})
class DoublesModule {}

type Frame = { event: string; data: any };
function parseSse(body: string): Frame[] {
  return body
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const [e, d] = block.split('\n');
      return { event: e!.replace('event: ', ''), data: JSON.parse(d!.replace('data: ', '')) };
    });
}
const sse = (res: request.Test) => res.buffer(true).parse((r, cb) => {
  let d = '';
  r.on('data', (c) => (d += String(c)));
  r.on('end', () => cb(null, d));
});

describe('chat HTTP (real AppModule, test schema, test graph)', () => {
  let t: TestDatabase;
  let g: TestGraph;
  let app: INestApplication;
  let finished: boolean[];
  let graphRead: Neo4jService['read'];
  // The real registry logic with a fake key: never calls Google.
  let registry = new ModelRegistry({ get: () => 'fake-key' } as never);
  const generator = new CannedReplyGenerator();
  const teamId = () => g.teamId;

  beforeAll(async () => {
    t = await createTestDatabase('chat', schema);
    g = createTestGraph('chat');
    finished = [];
    graphRead = g.graph.read.bind(g.graph);
    // Wraps the generator to see whether it was stopped (no leaked work) after a disconnect.
    const watched = {
      async *generate(input: Parameters<CannedReplyGenerator['generate']>[0]) {
        let completed = false;
        try {
          yield* generator.generate(input);
          completed = !input.signal.aborted;
        } finally {
          finished.push(completed);
        }
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, DoublesModule] })
      .overrideProvider(getDrizzleToken())
      .useValue(t.db)
      .overrideProvider(Neo4jService)
      .useValue({ read: (...a: Parameters<Neo4jService['read']>) => graphRead(...a), ping: async () => undefined })
      .overrideProvider(ModelRegistry)
      .useValue({ assertConnected: (id: string) => registry.assertConnected(id), languageModel: (id: string) => registry.languageModel(id), connectedOnly: (m: { id: string }[]) => registry.connectedOnly(m) })
      .overrideProvider(CurrentTeam)
      .useValue({ teamId: g.teamId, team: { id: g.teamId, name: 't' }, user: { name: 'u', role: 'owner' } })
      .overrideProvider(PROJECT_VIEW)
      .useValue({ get: async (_t: string, id: string) => (id === 'client-portal' ? projectView : null) })
      .overrideProvider(SETTINGS_READER)
      .useValue({ roleSetups: async () => roleSetups, models: async () => models, personas: async () => [{ id: 'p1', name: 'Fullstack', summary: 'Ships features end to end.' }] })
      .overrideProvider(REPLY_GENERATOR)
      .useValue(watched)
      .compile();
    generator.delayMs = 0;
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await g?.cleanup();
    await t?.teardown();
  });

  it('GET chat on an empty project returns an empty "New chat" thread matching ChatThread', async () => {
    const res = await request(app.getHttpServer()).get('/api/projects/client-portal/chat').expect(200);
    expect(res.body).toEqual({
      project: projectView,
      title: 'New chat',
      roles: [
        { role: 'architect', label: 'Architect' },
        { role: 'dev', label: 'Dev' },
        { role: 'qa', label: 'QA' },
        { role: 'review', label: 'Review' },
      ],
      models: models.slice(0, 2),
      defaultRole: 'architect',
      defaultModelId: OPUS,
      toolsLine: '7 skills · 2 MCP servers available',
      webSearch: { available: false },
      messages: [],
    });
  });

  it('unknown project: 404 on GET, POST and search', async () => {
    const server = app.getHttpServer();
    await request(server).get('/api/projects/nope/chat').expect(404);
    await request(server).post('/api/projects/nope/chat').send({ role: 'architect', modelId: 'claude-opus', text: 'hi' }).expect(404);
    await request(server).get('/api/projects/nope/graph/search?q=x').expect(404);
  });

  it('POST validation errors are JSON 400s before any stream and persist nothing', async () => {
    const server = app.getHttpServer();
    const url = '/api/projects/client-portal/chat';
    const bad = [
      { role: 'architect', modelId: 'claude-opus', text: '   ' },
      { role: 'architect', modelId: 'claude-opus', text: 'x'.repeat(4001) },
      { role: 'ceo', modelId: 'claude-opus', text: 'hi' },
      { role: 'architect', modelId: 'no-such-model', text: 'hi' },
      { role: 'architect', text: 'hi' },
    ];
    for (const body of bad) {
      const res = await request(server).post(url).send(body).expect(400);
      expect(res.headers['content-type']).toMatch(/json/);
    }
    expect(await t.db.select().from(messages)).toHaveLength(0);
  });

  it('an unconnected model is a JSON 400 before any stream, and a missing key is a JSON 503; nothing is persisted', async () => {
    const server = app.getHttpServer();
    const url = '/api/projects/client-portal/chat';
    const res = await request(server).post(url).send({ role: 'architect', modelId: 'claude-opus', text: 'hi' }).expect(400);
    expect(res.headers['content-type']).toMatch(/json/);
    expect(res.body.message).toMatch(/not connected/);
    registry = new ModelRegistry({ get: () => undefined } as never);
    try {
      const no = await request(server).post(url).send({ role: 'architect', modelId: OPUS, text: 'hi' }).expect(503);
      expect(no.headers['content-type']).toMatch(/json/);
    } finally {
      registry = new ModelRegistry({ get: () => 'fake-key' } as never);
    }
    expect(await t.db.select().from(messages)).toHaveLength(0);
  });

  it('POST streams tool_call, token and done in order, and persists both messages', async () => {
    const res = await sse(
      request(app.getHttpServer()).post('/api/projects/client-portal/chat').send({ role: 'architect', modelId: SONNET, text: '  How are sessions handled?  ' }),
    ).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const frames = parseSse(res.body as string);
    const kinds = frames.map((f) => f.event);
    expect(kinds.slice(0, 3)).toEqual(['tool_call', 'tool_call', 'tool_call']);
    expect(kinds.at(-1)).toBe('done');
    expect(kinds.slice(3, -1).every((k) => k === 'token')).toBe(true);
    const done = frames.at(-1)!.data;
    expect(done).toMatchObject({ role: 'assistant', speaker: 'Architect · Gemini 3 Flash (preview)', text: cannedReply.text, toolCalls: cannedReply.toolCalls, sources: cannedReply.sources.map((x) => ({ ...x, cited: x.n === 1 })) });
    expect(typeof done.id).toBe('string');

    const thread = (await request(app.getHttpServer()).get('/api/projects/client-portal/chat').expect(200)).body;
    expect(thread.title).toBe('How are sessions handled?');
    expect(thread.messages).toHaveLength(2);
    expect(thread.messages[0]).toMatchObject({ role: 'user', text: 'How are sessions handled?' });
    expect(thread.messages[0].speaker).toBeUndefined();
    expect(thread.messages[1]).toEqual(done);

    // a second send continues the same conversation
    await sse(request(app.getHttpServer()).post('/api/projects/client-portal/chat').send({ role: 'dev', modelId: OPUS, text: 'again' })).expect(200);
    expect(await t.db.select().from(conversations).where(eq(conversations.teamId, teamId()))).toHaveLength(1);
    const again = (await request(app.getHttpServer()).get('/api/projects/client-portal/chat')).body;
    expect(again.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(again.messages[3].speaker).toBe('Dev · Gemini 3.5 Flash-Lite');
  });

  it('project chat history: a new conversation keeps the old one listed, openable and continuable; foreign ids are 404', async () => {
    const send = (extra: object) => sse(request(app.getHttpServer()).post('/api/projects/client-portal/chat').send({ role: 'architect', modelId: SONNET, text: 'q', ...extra })).expect(200);
    await send({ text: 'history one', newConversation: true });
    await send({ text: 'history two', newConversation: true });
    const threads = (await request(app.getHttpServer()).get('/api/projects/client-portal/chat/threads').expect(200)).body;
    // earlier tests in this file leave conversations too: look at the two newest
    expect(threads.slice(0, 2).map((x: { title: string; messageCount: number; projectId: string }) => [x.title, x.messageCount, x.projectId])).toEqual([['history two', 2, 'client-portal'], ['history one', 2, 'client-portal']]);

    const old = (await request(app.getHttpServer()).get(`/api/projects/client-portal/chat/threads/${threads[1].id}`).expect(200)).body;
    expect(old.title).toBe('history one');
    expect(old.messages).toHaveLength(2);
    expect(old.project.id).toBe('client-portal'); // the same ChatThread shape as GET /chat

    await send({ text: 'back to one', conversationId: threads[1].id });
    expect((await request(app.getHttpServer()).get(`/api/projects/client-portal/chat/threads/${threads[1].id}`)).body.messages).toHaveLength(4);
    expect((await request(app.getHttpServer()).get('/api/projects/client-portal/chat/threads')).body).toHaveLength(threads.length); // continuing made no new conversation

    await request(app.getHttpServer()).get('/api/projects/client-portal/chat/threads/nope').expect(404);
    await request(app.getHttpServer()).get('/api/projects/nope/chat/threads').expect(404);
    await sse(request(app.getHttpServer()).post('/api/projects/client-portal/chat').send({ role: 'architect', modelId: SONNET, text: 'x', conversationId: 'nope' })).expect(404);
  });

  it('a client that disconnects mid-stream leaves the user message, no assistant message, and stops the generator', async () => {
    await t.db.delete(messages);
    await t.db.delete(conversations);
    finished.length = 0;
    generator.delayMs = 15;
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    await new Promise<void>((resolve, reject) => {
      const req = httpRequest(
        { port, path: '/api/projects/client-portal/chat', method: 'POST', headers: { 'content-type': 'application/json' } },
        (res: IncomingMessage) => {
          res.once('data', () => {
            req.destroy(); // client goes away after the first event
            resolve();
          });
        },
      );
      req.on('error', () => undefined);
      req.write(JSON.stringify({ role: 'architect', modelId: OPUS, text: 'drop me' }));
      req.end();
      setTimeout(() => reject(new Error('no data')), 5000);
    });
    await vi.waitFor(() => expect(finished).toEqual([false]), { timeout: 3000 });
    generator.delayMs = 0;
    const rows = await t.db.select().from(messages);
    expect(rows.map((r) => r.role)).toEqual(['user']);
  });

  it('team scoping: other teams rows are invisible and untouched', async () => {
    await t.db.delete(messages);
    await t.db.delete(conversations);
    await t.db.insert(conversations).values({ id: 'other-c', teamId: 'other-team', projectId: 'client-portal', title: 'Other team chat' });
    await t.db.insert(messages).values({ id: 'other-m', teamId: 'other-team', conversationId: 'other-c', role: 'user', text: 'secret', position: 1 });
    const thread = (await request(app.getHttpServer()).get('/api/projects/client-portal/chat').expect(200)).body;
    expect(thread.title).toBe('New chat');
    expect(thread.messages).toEqual([]);
    await sse(request(app.getHttpServer()).post('/api/projects/client-portal/chat').send({ role: 'qa', modelId: OPUS, text: 'mine' })).expect(200);
    const other = await t.db.select().from(messages).where(and(eq(messages.teamId, 'other-team')));
    expect(other).toHaveLength(1);
    expect(await t.db.select().from(messages).where(eq(messages.teamId, teamId()))).toHaveLength(2);
  });

  it('seed is idempotent and produces the mock thread', async () => {
    await t.db.delete(messages);
    await t.db.delete(conversations);
    // the seed uses the hard-coded team of CurrentTeam; read it back through the same team id
    await seed(t.db);
    await seed(t.db);
    const rows = await t.db.select().from(messages);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ role: 'assistant', speaker: 'Architect · Claude Sonnet', toolCalls: cannedReply.toolCalls, sources: cannedReply.legacySources });
    expect(await t.db.select().from(conversations)).toHaveLength(1);
  });

  describe('graph search', () => {
    const url = '/api/projects/client-portal/graph/search';
    beforeAll(async () => {
      const make = (team: string, label: string, id: string, title: string, summary: string, projectId: string) =>
        g.graph.write(team, `CREATE (:${label} {teamId: $teamId, testRun: $testRun, id: $id, title: $title, summary: $summary, projectId: $projectId})`, {
          testRun: g.testRun, id, title, summary, projectId,
        });
      await make(g.teamId, 'Run', `${g.testRun}-r1`, 'Add Idle Timeout', 'sliding refresh', 'hr-app');
      await make(g.teamId, 'Decision', `${g.testRun}-d1`, 'ADR-019', 'idle TIMEOUT of 30 minutes', 'hr-app');
      await make(g.teamId, 'Artifact', `${g.testRun}-a1`, 'Notes', 'unrelated', 'client-portal');
      await make(g.teamId, 'Project', `${g.testRun}-p1`, 'idle timeout project', 'wrong label', 'client-portal');
      await make('other-team', 'Run', `${g.testRun}-r2`, 'idle timeout of another team', '', 'x');
    });

    it('finds runs and decisions of the team, case-insensitively, across projects, with the right shape', async () => {
      const res = await request(app.getHttpServer()).get(`${url}?q=idle timeout`).expect(200);
      expect(res.body).toEqual([
        { kind: 'decision', id: `${g.testRun}-d1`, title: 'ADR-019', summary: 'idle TIMEOUT of 30 minutes', projectId: 'hr-app', runId: '' },
        { kind: 'run', id: `${g.testRun}-r1`, title: 'Add Idle Timeout', summary: 'sliding refresh', projectId: 'hr-app', runId: `${g.testRun}-r1` },
      ]);
    });

    it('matches word by word and ranks the node with more matching words first', async () => {
      // d1 contains timeout, of, 30 and minutes; r1 only timeout; a1 none of them
      const res = await request(app.getHttpServer()).get(`${url}?q=timeout of 30 minutes`).expect(200);
      expect(res.body.map((r: { id: string }) => r.id)).toEqual([`${g.testRun}-d1`, `${g.testRun}-r1`]);
      // the whole phrase is in no title, but one word of it is: it still finds the run
      const partial = await request(app.getHttpServer()).get(`${url}?q=sliding window refresh policy`).expect(200);
      expect(partial.body.map((r: { id: string }) => r.id)).toEqual([`${g.testRun}-r1`]);
    });

    it('a query with no usable words answers an empty list, not an error', async () => {
      expect((await request(app.getHttpServer()).get(`${url}?q=a - b`).expect(200)).body).toEqual([]);
    });

    it('honours limit and rejects bad q and limit with 400', async () => {
      const server = app.getHttpServer();
      expect((await request(server).get(`${url}?q=idle&limit=1`).expect(200)).body).toHaveLength(1);
      await request(server).get(url).expect(400);
      await request(server).get(`${url}?q=`).expect(400);
      await request(server).get(`${url}?q=${'x'.repeat(201)}`).expect(400);
      await request(server).get(`${url}?q=x&limit=26`).expect(400);
      await request(server).get(`${url}?q=x&limit=abc`).expect(400);
    });

    it('treats q as data, not Cypher', async () => {
      const res = await request(app.getHttpServer()).get(`${url}?q=${encodeURIComponent("' OR 1=1 //")}`).expect(200);
      expect(res.body).toEqual([]);
    });

    it('answers 503 with a clear message when Neo4j is down', async () => {
      const original = graphRead;
      graphRead = () => Promise.reject(new Error('connection refused'));
      try {
        const res = await request(app.getHttpServer()).get(`${url}?q=idle`).expect(503);
        expect(res.body.message).toMatch(/unavailable/i);
      } finally {
        graphRead = original;
      }
    });
  });
}, 60_000);
