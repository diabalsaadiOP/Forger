import { request as httpRequest, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { Client } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ModelRegistry } from '../src/ai/model-registry.js';
import { AppModule } from '../src/app.module.js';
import { SETTINGS_READER, WEB_SEARCH } from '../src/contracts/services.js';
import { Neo4jService } from '../src/graph/neo4j.service.js';
import * as chatSchema from '../src/chat/chat.schema.js';
import { conversations, messages } from '../src/chat/chat.schema.js';
import * as projectsSchema from '../src/projects/projects.schema.js';
import { projects } from '../src/projects/projects.schema.js';
import * as runsSchema from '../src/runs/runs.schema.js';
import * as foundationSchema from '../src/foundation/foundation.schema.js';
import * as usageSchema from '../src/usage/usage.schema.js';
import { CurrentTeam } from '../src/session/current-team.js';
import { createTestDatabase, createTestGraph, loadTestEnv, type TestDatabase, type TestGraph } from './db-test-utils.js';

// The real AppModule on a throwaway schema and tagged graph nodes; the model is a scripted mock, so no Google call is made.
const FLASH = 'gemini-3.5-flash-lite';
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
const finish = (unified: 'stop' | 'tool-calls') => ({ type: 'finish' as const, finishReason: { unified, raw: undefined }, usage });
type Step = { stream: ReadableStream<any> };
const answer = (...words: string[]): Step => ({
  stream: simulateReadableStream({ chunks: [{ type: 'text-start', id: 't' }, ...words.map((delta) => ({ type: 'text-delta', id: 't', delta })), { type: 'text-end', id: 't' }, finish('stop')] }) as ReadableStream<any>,
});
const slowAnswer = (n: number): Step => ({
  stream: simulateReadableStream({
    chunkDelayInMs: 25,
    chunks: [{ type: 'text-start', id: 't' }, ...Array.from({ length: n }, () => ({ type: 'text-delta', id: 't', delta: 'word ' })), { type: 'text-end', id: 't' }, finish('stop')],
  }) as ReadableStream<any>,
});
const call = (toolName: string, input: object): Step => ({
  stream: simulateReadableStream({ chunks: [{ type: 'tool-call', toolCallId: `c-${toolName}`, toolName, input: JSON.stringify(input) }, finish('tool-calls')] }) as ReadableStream<any>,
});

type Frame = { event: string; data: any };
const parseSse = (body: string): Frame[] =>
  body
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const [e, d] = block.split('\n');
      return { event: e!.replace('event: ', ''), data: JSON.parse(d!.replace('data: ', '')) };
    });
const sse = (res: request.Test) =>
  res.buffer(true).parse((r, cb) => {
    let d = '';
    r.on('data', (c) => (d += String(c)));
    r.on('end', () => cb(null, d));
  });

describe('Workspace chat (e2e, scripted model, throwaway schema, tagged graph)', () => {
  let t: TestDatabase;
  let g: TestGraph;
  let app: INestApplication<App>;
  let graphDown = false;
  let queue: Step[] = [];
  let registryKey: string | undefined = 'fake-key';
  // the web search of the chat: off unless a test turns it on; never the real one
  const web = { on: false, queries: [] as string[], hits: [{ title: 'Personal Data Protection Law', url: 'https://example.gov.jo/pdpl', snippet: 'Law no. 24 of 2023.' }, { title: 'Evil', url: 'javascript:alert(1)', snippet: 'x' }] };
  const webSearch = { available: () => web.on, search: async (q: string) => (web.queries.push(q), web.hits) };
  const mock = new MockLanguageModelV4({ doStream: async () => queue.shift() ?? answer('no script') });
  const http = () => request(app.getHttpServer());
  const post = (body: object) => sse(http().post('/api/chat').send(body));
  const node = (team: string, label: string, id: string, title: string, summary: string, projectId: string, runId?: string) =>
    g.graph.write(team, `CREATE (:${label} {teamId: $teamId, testRun: $testRun, id: $id, title: $title, summary: $summary, projectId: $projectId, runId: $runId, kind: $kind})`, {
      testRun: g.testRun,
      id,
      title,
      summary,
      projectId,
      runId: runId ?? null,
      kind: label.toLowerCase(),
    });

  beforeAll(async () => {
    t = await createTestDatabase('wschat', { ...chatSchema, ...projectsSchema, ...runsSchema, ...usageSchema, ...foundationSchema });
    g = createTestGraph('wschat');
    const graph = {
      read: (...a: Parameters<Neo4jService['read']>) => (graphDown ? Promise.reject(new Error('graph down')) : g.graph.read(...a)),
      write: (...a: Parameters<Neo4jService['write']>) => g.graph.write(...a),
      ping: async () => undefined,
    };
    const registry = () => new ModelRegistry({ get: () => registryKey } as never);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ModelRegistry)
      .useValue({
        assertConnected: (id: string) => registry().assertConnected(id),
        connectedOnly: (m: { id: string }[]) => registry().connectedOnly(m),
        configured: (id: string) => id.startsWith('gemini'), // only the Google key is set in tests
        languageModel: (id: string) => {
          registry().languageModel(id); // 400 or 503 exactly like the real registry
          return mock;
        },
      })
      .overrideProvider(SETTINGS_READER)
      .useValue({ counts: async () => ({ skills: 0, mcpServers: 0 }), runTools: async () => ({ skills: { total: 0, team: 0, project: 0 }, mcpServers: [], needsApproval: [] }), personas: async () => [], roleSetups: async () => [], models: async () => [] })
      .overrideProvider(getDrizzleToken())
      .useValue(t.db)
      .overrideProvider(WEB_SEARCH)
      .useValue(webSearch)
      .overrideProvider(Neo4jService)
      .useValue(graph)
      .overrideProvider(CurrentTeam)
      .useValue({ teamId: g.teamId, team: { id: g.teamId, name: 'Test team' }, user: { name: 'Diab', role: 'owner' } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    await t.db.insert(projects).values([
      { teamId: g.teamId, id: 'portal', name: 'Client Portal', repoUrl: 'https://github.com/o/portal', personaId: 'p' },
      { teamId: g.teamId, id: 'hr-app', name: 'HR app', repoUrl: 'https://github.com/o/hr', personaId: 'p' },
      { teamId: 'other-team', id: 'secret-project', name: 'Secret project', repoUrl: 'https://github.com/o/secret', personaId: 'p' },
    ]);
    await node(g.teamId, 'Run', 'run-1', 'Add idle timeout', 'Sliding session refresh', 'hr-app', 'run-1');
    await node(g.teamId, 'Decision', 'dec-1', 'ADR-019 idle timeout', 'Thirty minutes of idle time ends a session', 'hr-app', 'run-1');
    await node(g.teamId, 'Artifact', 'art-1', 'Idle timeout notes', 'Notes about timeouts in the portal', 'portal'); // no run: no href
    await node('other-team', 'Run', 'other-run', 'Idle timeout of another team', 'must never show', 'secret-project', 'other-run');
  }, 90_000);

  afterAll(async () => {
    await app?.close();
    await g?.cleanup();
    await t?.teardown();
  }, 60_000);

  beforeEach(async () => {
    queue = [];
    web.on = false;
    web.queries.length = 0;
    graphDown = false;
    registryKey = 'fake-key';
    mock.doStreamCalls.length = 0;
    await t.db.delete(messages);
    await t.db.delete(conversations);
  });

  it('GET /api/chat on a fresh workspace is an empty "New chat" with the project list for the scope select', async () => {
    const res = await http().get('/api/chat').expect(200);
    expect(res.body).toEqual({
      title: 'New chat',
      models: [
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite · Google' },
        { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (preview) · Google' },
      ],
      defaultModelId: FLASH,
      messages: [],
      projects: [
        { id: 'hr-app', name: 'HR app' },
        { id: 'portal', name: 'Client Portal' },
      ].sort((a, b) => a.name.localeCompare(b.name)),
      toolsLine: expect.stringContaining('2 projects'),
      webSearch: { available: false },
    });
  });

  it('POST streams tool_call, token, done with server-computed sources; markers are validated; both messages are stored', async () => {
    queue = [call('graph_search', { query: 'idle timeout' }), answer('Sessions end after 30 idle minutes [2]. ', 'A run added it [1]. ', 'A made-up claim [9].')];
    const res = await post({ modelId: FLASH, text: '  How do we handle idle timeouts?  ' }).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const frames = parseSse(res.body as string);
    const kinds = frames.map((f) => f.event);
    expect(kinds[0]).toBe('tool_call');
    expect(kinds.at(-1)).toBe('done');
    expect(kinds.slice(1, -1).every((k) => k === 'token')).toBe(true);
    expect(frames.filter((f) => f.event === 'done' || f.event === 'error')).toHaveLength(1);
    expect(frames[0]!.data).toMatchObject({ name: 'graph_search', input: 'idle timeout', result: expect.stringMatching(/^3 results/) });

    const done = frames.at(-1)!.data;
    expect(done).toMatchObject({ role: 'assistant', speaker: 'Workspace · Gemini 3.5 Flash-Lite' });
    expect(done.text).not.toContain('[9]');
    expect(done.text).toContain('[1]');
    expect(done.text).toContain('[2]');
    const bySource = Object.fromEntries(done.sources.map((s: any) => [s.id, s]));
    expect(done.sources.map((s: any) => s.n)).toEqual([1, 2, 3]);
    expect(Object.keys(bySource).sort()).toEqual(['art-1', 'dec-1', 'run-1']);
    expect(bySource['run-1']).toMatchObject({ kind: 'run', projectId: 'hr-app', projectName: 'HR app', href: '/projects/hr-app/runs/run-1' });
    expect(bySource['dec-1']).toMatchObject({ kind: 'decision', href: '/projects/hr-app/runs/run-1' });
    expect(bySource['art-1'].href).toBeUndefined();
    expect(bySource['art-1'].projectName).toBe('Client Portal');
    // cited vs consulted follows the numbers in the text
    expect(done.sources.filter((s: any) => s.cited).map((s: any) => s.n).sort()).toEqual([1, 2]);
    expect(done.sources.find((s: any) => s.n === 3).cited).toBe(false);
    // the model saw the system prompt layers and the data block with cite numbers
    const prompt = JSON.stringify(mock.doStreamCalls[1]!.prompt);
    expect(prompt).toContain('Layer 3: task context');
    expect(prompt).toContain('graph_data');

    const thread = (await http().get('/api/chat').expect(200)).body;
    expect(thread.title).toBe('How do we handle idle timeouts?');
    expect(thread.messages).toHaveLength(2);
    expect(thread.messages[0]).toMatchObject({ role: 'user', text: 'How do we handle idle timeouts?' });
    expect(thread.messages[1]).toEqual(done);
    const [row] = await t.db.select().from(conversations);
    expect(row!.projectId).toBeNull();
  });

  it('an empty graph gives an empty sources list', async () => {
    queue = [call('graph_search', { query: 'kubernetes operators' }), answer("Forger's knowledge graph has nothing on that yet. [1]")];
    const frames = parseSse(((await post({ modelId: FLASH, text: 'kubernetes?' }).expect(200)).body as string));
    const done = frames.at(-1)!;
    expect(done.event).toBe('done');
    expect(done.data.sources).toEqual([]);
    expect(done.data.text).toBe("Forger's knowledge graph has nothing on that yet.");
    expect(frames[0]!.data.result).toBe('no results');
  });

  it('never returns nodes of another team', async () => {
    queue = [call('graph_search', { query: 'idle timeout of another team' }), answer('ok')];
    const done = parseSse(((await post({ modelId: FLASH, text: 'x' }).expect(200)).body as string)).at(-1)!.data;
    const ids = done.sources.map((s: any) => s.id);
    expect(ids).not.toContain('other-run');
    expect(JSON.stringify(done)).not.toContain('must never show');
    expect(JSON.stringify(mock.doStreamCalls.map((c) => c.prompt))).not.toContain('must never show');
  });

  it('list_projects returns only the team projects, each a project source with an internal href', async () => {
    queue = [call('list_projects', {}), answer('You have [1] and [2].')];
    const frames = parseSse(((await post({ modelId: FLASH, text: 'which projects?' }).expect(200)).body as string));
    expect(frames[0]!.data).toMatchObject({ name: 'list_projects', result: '2 results: Client Portal; HR app' });
    const { sources } = frames.at(-1)!.data;
    expect(sources.map((s: any) => [s.kind, s.title, s.href, s.cited])).toEqual([
      ['project', 'Client Portal', '/projects/portal', true],
      ['project', 'HR app', '/projects/hr-app', true],
    ]);
    expect(JSON.stringify(sources)).not.toContain('Secret project');
  });

  it('a projectId limits the graph tools to that project', async () => {
    queue = [call('graph_search', { query: 'idle timeout' }), answer('Only HR [1].')];
    const done = parseSse(((await post({ modelId: FLASH, text: 'idle?', projectId: 'hr-app' }).expect(200)).body as string)).at(-1)!.data;
    expect(done.sources.every((s: any) => s.projectId === 'hr-app')).toBe(true);
    expect(done.sources.map((s: any) => s.id).sort()).toEqual(['dec-1', 'run-1']);
    expect(JSON.stringify(mock.doStreamCalls[0]!.prompt)).toContain('only the project \\"HR app\\"');
    queue = [call('list_projects', {}), answer('one [1]')];
    const scoped = parseSse(((await post({ modelId: FLASH, text: 'list', projectId: 'hr-app', newConversation: true }).expect(200)).body as string)).at(-1)!.data;
    expect(scoped.sources.map((s: any) => s.title)).toEqual(['HR app']);
  });

  it('Neo4j down: the answer still arrives, with no sources', async () => {
    graphDown = true;
    queue = [call('graph_search', { query: 'idle timeout' }), answer('The graph is unavailable, so from general knowledge only.')];
    const frames = parseSse(((await post({ modelId: FLASH, text: 'idle?' }).expect(200)).body as string));
    expect(frames[0]!.data.result).toMatch(/unavailable/);
    expect(frames.at(-1)!.event).toBe('done');
    expect(frames.at(-1)!.data.sources).toEqual([]);
  });

  it('pre-flight errors are JSON before any stream and store nothing', async () => {
    const bad = await http().post('/api/chat').send({ modelId: 'claude-opus', text: 'hi' }).expect(400);
    expect(bad.headers['content-type']).toMatch(/json/);
    expect(bad.body.message).toMatch(/not connected/);
    await http().post('/api/chat').send({ modelId: FLASH, text: 'hi', projectId: 'nope' }).expect(404);
    await http().post('/api/chat').send({ modelId: FLASH, text: 'hi', projectId: 'secret-project' }).expect(404); // another team's project
    for (const body of [{ modelId: FLASH, text: '   ' }, { modelId: FLASH, text: 'x'.repeat(4001) }, { text: 'hi' }, { modelId: FLASH, text: 'hi', newConversation: 'yes' }]) {
      const res = await http().post('/api/chat').send(body).expect(400);
      expect(res.headers['content-type']).toMatch(/json/);
    }
    registryKey = undefined;
    const noKey = await http().post('/api/chat').send({ modelId: FLASH, text: 'hi' }).expect(503);
    expect(noKey.headers['content-type']).toMatch(/json/);
    expect(await t.db.select().from(messages)).toHaveLength(0);
  });

  it('newConversation starts a fresh conversation and keeps the old one stored', async () => {
    queue = [answer('one')];
    await post({ modelId: FLASH, text: 'first chat' }).expect(200);
    queue = [answer('two')];
    await post({ modelId: FLASH, text: 'same chat' }).expect(200);
    expect(await t.db.select().from(conversations)).toHaveLength(1);
    queue = [answer('three')];
    await post({ modelId: FLASH, text: 'second chat', newConversation: true }).expect(200);
    expect(await t.db.select().from(conversations)).toHaveLength(2);
    expect(await t.db.select().from(messages)).toHaveLength(6);
    const thread = (await http().get('/api/chat').expect(200)).body;
    expect(thread.title).toBe('second chat');
    expect(thread.messages).toHaveLength(2);
  });

  it('past conversations are listed newest first, can be opened by id, and can be continued', async () => {
    queue = [answer('one')];
    await post({ modelId: FLASH, text: 'first chat' }).expect(200);
    queue = [answer('two')];
    await post({ modelId: FLASH, text: 'second chat', newConversation: true }).expect(200);
    const threads = (await http().get('/api/chat/threads').expect(200)).body;
    expect(threads.map((x: { title: string; messageCount: number; projectId: unknown }) => [x.title, x.messageCount, x.projectId])).toEqual([['second chat', 2, null], ['first chat', 2, null]]);
    expect(threads[0]).toMatchObject({ id: expect.any(String), updatedAt: expect.any(String) });

    const old = (await http().get(`/api/chat/threads/${threads[1].id}`).expect(200)).body;
    expect(old.title).toBe('first chat');
    expect(old.messages.map((m: { text: string }) => m.text)).toEqual(['first chat', 'one']);
    expect((await http().get('/api/chat').expect(200)).body.title).toBe('second chat'); // GET /chat is still the latest

    queue = [answer('back again')];
    await post({ modelId: FLASH, text: 'continuing the old one', conversationId: threads[1].id }).expect(200);
    const after = (await http().get(`/api/chat/threads/${threads[1].id}`).expect(200)).body;
    expect(after.messages.map((m: { text: string }) => m.text)).toEqual(['first chat', 'one', 'continuing the old one', 'back again']);
    expect(await t.db.select().from(conversations)).toHaveLength(2); // no third conversation
    expect((await http().get('/api/chat/threads').expect(200)).body[0].id).toBe(threads[1].id); // the continued one is now the newest
  });

  it('an unknown conversation, another team\'s and a project chat are 404 and nothing is stored', async () => {
    await t.db.insert(conversations).values([
      { id: 'theirs', teamId: 'other-team', projectId: null, title: 'not mine' },
      { id: 'pc2', teamId: g.teamId, projectId: 'portal', title: 'project chat' },
    ]);
    for (const id of ['nope', 'theirs', 'pc2']) {
      await http().get(`/api/chat/threads/${id}`).expect(404);
      await post({ modelId: FLASH, text: 'x', conversationId: id }).expect(404);
    }
    expect(await t.db.select().from(messages)).toHaveLength(0);
    expect((await http().get('/api/chat/threads').expect(200)).body).toEqual([]); // the list is only this team's workspace conversations
  });

  it('web search only on the user\'s choice: the tool is not offered otherwise, and asking for it without a key is a 503 that stores nothing', async () => {
    queue = [answer('no web here')];
    await post({ modelId: FLASH, text: 'plain question' }).expect(200);
    expect(JSON.stringify(mock.doStreamCalls[0]!.tools)).not.toContain('web_search');
    expect((await http().get('/api/chat').expect(200)).body.webSearch).toEqual({ available: false });

    const before = await t.db.select().from(messages);
    const res = await post({ modelId: FLASH, text: 'search the web', webSearch: true }).expect(503);
    expect(JSON.stringify(res.body)).toContain('TAVILY_API_KEY');
    expect(await t.db.select().from(messages)).toHaveLength(before.length);
  });

  it('with the user\'s choice the answer can use web results: numbered web sources with their own address, no internal link, and bad addresses dropped', async () => {
    web.on = true;
    expect((await http().get('/api/chat').expect(200)).body.webSearch).toEqual({ available: true });
    queue = [call('web_search', { query: 'jordan data protection law' }), answer('Guest data is regulated by the PDPL [1]. Another claim [2].')];
    const frames = parseSse(((await post({ modelId: FLASH, text: 'what law applies to guest data in Jordan?', webSearch: true }).expect(200)).body as string));
    expect(JSON.stringify(mock.doStreamCalls[0]!.tools)).toContain('web_search');
    expect(web.queries).toEqual(['jordan data protection law']);
    expect(frames.filter((f) => f.event === 'tool_call').map((f) => f.data.name)).toEqual(['web_search']);
    const done = frames.at(-1)!.data;
    expect(done.sources).toEqual([{ n: 1, kind: 'web', id: 'https://example.gov.jo/pdpl', title: 'Personal Data Protection Law', summary: 'Law no. 24 of 2023.', url: 'https://example.gov.jo/pdpl', cited: true }]); // the javascript: result never became a source, so [2] was removed
    expect(done.text).not.toContain('[2]');
  });

  it('saving to a project is the user\'s choice: the question, answer and sources become a note on that project, only for the team\'s own projects', async () => {
    web.on = true;
    queue = [call('web_search', { query: 'jordan data protection law' }), answer('Guest data is regulated by the PDPL [1].')];
    const done = parseSse(((await post({ modelId: FLASH, text: 'which law applies?', webSearch: true }).expect(200)).body as string)).at(-1)!.data;
    expect((await http().get('/api/projects/hr-app/documents').expect(200)).body).toEqual([]); // nothing is saved by itself

    const saved = (await http().post(`/api/chat/messages/${done.id}/save`).send({ projectId: 'hr-app' }).expect(201)).body;
    expect(saved).toMatchObject({ projectId: 'hr-app', projectName: 'HR app', title: 'Chat note: which law applies?' });
    const docs = (await http().get('/api/projects/hr-app/documents').expect(200)).body;
    expect(docs).toHaveLength(1);
    const note = (await http().get(`/api/projects/hr-app/documents/${docs[0].id}`).expect(200)).body;
    expect(note.content).toContain('## Question\nwhich law applies?');
    expect(note.content).toContain('Guest data is regulated by the PDPL [1].');
    expect(note.content).toContain('1. [Personal Data Protection Law](https://example.gov.jo/pdpl)');

    await http().post(`/api/chat/messages/${done.id}/save`).send({ projectId: 'secret-project' }).expect(404); // another team's project
    await http().post(`/api/chat/messages/${done.id}/save`).send({ projectId: 'nope' }).expect(404);
    await http().post('/api/chat/messages/nope/save').send({ projectId: 'hr-app' }).expect(404);
    const userMessage = (await t.db.select().from(messages)).find((m) => m.role === 'user')!;
    await http().post(`/api/chat/messages/${userMessage.id}/save`).send({ projectId: 'hr-app' }).expect(404); // only an answer can be saved
    await http().post(`/api/chat/messages/${done.id}/save`).send({}).expect(400);
  });

  it('a chat is saved in the graph too: a Conversation in its project, linked to what its answers cited, and found later only when useful', async () => {
    const read = (cypher: string, params: Record<string, unknown> = {}) => g.graph.read<Record<string, unknown>>(g.teamId, cypher, params);
    const t1 = 'what did we decide about the quokka session timeout?'; // (earlier tests in this file leave their own Conversation nodes in this graph)
    // a chat with a cited answer is useful
    queue = [call('graph_search', { query: 'idle timeout' }), answer('Sessions end after 30 idle minutes [2], the quokka rule. A run added it [1].')];
    await post({ modelId: FLASH, text: t1 }).expect(200);
    const useful = await read('MATCH (c:Conversation {teamId: $teamId, title: $t}) RETURN c.id AS id, c.useful AS useful, c.title AS title, c.summary AS summary', { t: t1 });
    expect(useful).toHaveLength(1);
    expect(useful[0]).toMatchObject({ useful: true, title: t1 });
    expect(String(useful[0]!.summary)).toContain('Sessions end after 30 idle minutes');
    const cited = await read('MATCH (:Conversation {teamId: $teamId, title: $t})-[:CITED]->(n) RETURN n.id AS id ORDER BY id', { t: t1 });
    expect(cited.map((r) => r.id)).toEqual(['dec-1', 'run-1']);

    // a chat nobody cited anything in is stored but not useful
    queue = [answer('I have no idea about quokka.')];
    await post({ modelId: FLASH, text: 'tell me about the quokka timeout', newConversation: true }).expect(200);
    expect((await read('MATCH (c:Conversation {teamId: $teamId, title: $t}) RETURN c.useful AS useful', { t: 'tell me about the quokka timeout' })).map((r) => r.useful)).toEqual([false]);

    // a later chat finds the useful one (with a link back to it), and never the other
    queue = [call('graph_search', { query: 'quokka' }), answer('An earlier chat covered it [1].')];
    const done = parseSse(((await post({ modelId: FLASH, text: 'anything on quokka timeouts?', newConversation: true }).expect(200)).body as string)).at(-1)!.data;
    const chat = done.sources.find((x: { kind: string }) => x.kind === 'conversation');
    expect(chat).toMatchObject({ kind: 'conversation', title: t1, href: `/chat?thread=${String(useful[0]!.id)}` });
    expect(done.sources.map((x: { title: string }) => x.title)).not.toContain('tell me about the quokka timeout'); // stored, but not useful: never a source
  });

  it('a client that disconnects mid-stream keeps the user message and writes no assistant message', async () => {
    queue = [slowAnswer(60)];
    await app.listen(0);
    const { port } = (app.getHttpServer() as unknown as { address(): AddressInfo }).address();
    await new Promise<void>((resolve, reject) => {
      const req = httpRequest({ port, path: '/api/chat', method: 'POST', headers: { 'content-type': 'application/json' } }, (res: IncomingMessage) => {
        res.once('data', () => {
          req.destroy();
          resolve();
        });
      });
      req.on('error', () => undefined);
      req.write(JSON.stringify({ modelId: FLASH, text: 'drop me' }));
      req.end();
      setTimeout(() => reject(new Error('no data')), 8000);
    });
    await new Promise((r) => setTimeout(r, 600));
    expect((await t.db.select().from(messages)).map((m) => m.role)).toEqual(['user']);
  });

  it('project chat rows and workspace rows do not mix', async () => {
    await t.db.insert(conversations).values({ id: 'pc', teamId: g.teamId, projectId: 'portal', title: 'project chat' });
    await t.db.insert(messages).values({ id: 'pm', teamId: g.teamId, conversationId: 'pc', role: 'user', text: 'in the project', position: 1 });
    const thread = (await http().get('/api/chat').expect(200)).body;
    expect(thread.title).toBe('New chat');
    expect(thread.messages).toEqual([]);
  });

  it('wrote nothing to the public schema', async () => {
    const env = loadTestEnv();
    const client = new Client({ connectionString: env.DATABASE_URL.replace('-pooler', '') });
    await client.connect();
    try {
      for (const table of ['conversations', 'messages']) {
        const exists = await client.query(`select to_regclass('public.${table}') as r`);
        if (exists.rows[0].r) {
          const rows = await client.query(`select count(*)::int as n from public.${table} where team_id = $1`, [g.teamId]);
          expect(rows.rows[0].n).toBe(0);
        }
      }
    } finally {
      await client.end();
    }
  });
});
