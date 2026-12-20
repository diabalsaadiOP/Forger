import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { ModelRegistry } from '../src/ai/model-registry.js';
import { REPO_CREDENTIALS, SETTINGS_READER, type RepoCredentials, type SettingsReader } from '../src/contracts/services.js';
import { Neo4jService } from '../src/graph/neo4j.service.js';
import * as projectsSchema from '../src/projects/projects.schema.js';
import * as runsSchema from '../src/runs/runs.schema.js';
import * as usageSchema from '../src/usage/usage.schema.js';
import { projects } from '../src/projects/projects.schema.js';
import { CurrentTeam } from '../src/session/current-team.js';
import { createTestDatabase, loadTestEnv, type TestDatabase } from './db-test-utils.js';

// Real AppModule on a throwaway Postgres schema. Settings and Neo4j are doubles: this spec only touches projects.
const settingsDouble = {
  counts: async () => ({ skills: 0, mcpServers: 0 }),
  personas: async () => [{ id: 'p', name: 'P', summary: '' }],
} as unknown as SettingsReader;

const MARKER = 'ghp_MARKER0123456789-xyz';
const TEAM = 'team-a';
const OTHER = 'team-b';

describe('Repo credentials (e2e)', () => {
  let t: TestDatabase;
  let db: NodePgDatabase;
  let app: INestApplication<App>;
  let creds: RepoCredentials;
  let secretMissing = false;
  const current = { teamId: TEAM, team: { id: TEAM, name: 'A' }, user: { name: 'Diab', role: 'owner' } };
  const http = () => request(app.getHttpServer());
  const stored = async (teamId = TEAM, id = 'p1') => (await db.select().from(projects).where(eq(projects.id, id))).find((r) => r.teamId === teamId)?.repoTokenEncrypted;

  // Everything the process wrote to stdout/stderr, to prove no log line holds a token.
  const logs: string[] = [];
  const spies: Array<() => void> = [];

  beforeAll(async () => {
    t = await createTestDatabase('repocreds', { ...projectsSchema, ...runsSchema, ...usageSchema });
    db = t.db;
    await db.insert(projects).values([
      { teamId: TEAM, id: 'p1', name: 'One', repoUrl: 'github.com/a/one', personaId: 'p' },
      { teamId: OTHER, id: 'p1', name: 'Other', repoUrl: 'github.com/b/one', personaId: 'p' },
    ]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ModelRegistry)
      .useValue(Object.assign(new ModelRegistry({ get: () => 'k' } as never), { languageModel: () => undefined }))
      .overrideProvider(SETTINGS_READER)
      .useValue(settingsDouble)
      .overrideProvider(getDrizzleToken())
      .useValue(db)
      .overrideProvider(Neo4jService)
      .useValue({ read: async () => [], write: async () => [], onModuleDestroy: async () => undefined })
      .overrideProvider(CurrentTeam)
      .useValue(current)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    const sink = (m: unknown, ...rest: unknown[]) => void logs.push([m, ...rest].map(String).join(' '));
    app.useLogger({ log: sink, error: sink, warn: sink, debug: sink, verbose: sink, fatal: sink });
    await app.init();
    creds = app.get<RepoCredentials>(REPO_CREDENTIALS);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    vi.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => (secretMissing && key === 'FORGER_SECRET' ? undefined : (get as (...a: unknown[]) => unknown)(key, ...rest))) as never);
    for (const stream of [process.stdout, process.stderr]) {
      const original = stream.write.bind(stream);
      stream.write = ((chunk: unknown, ...rest: unknown[]) => {
        logs.push(String(chunk));
        return (original as (...a: unknown[]) => boolean)(chunk, ...rest);
      }) as never;
      spies.push(() => (stream.write = original as never));
    }
  }, 60_000);

  afterAll(async () => {
    spies.forEach((restore) => restore());
    await app?.close();
    await t.teardown();
  }, 60_000);

  it('is configured with a FORGER_SECRET for these tests', () => {
    expect(loadTestEnv().FORGER_SECRET).toBeTruthy();
  });

  it('starts with no token', async () => {
    expect((await http().get('/api/projects/p1').expect(200)).body.repoTokenSet).toBe(false);
    expect(await creds.getToken(TEAM, 'p1')).toBeNull();
  });

  it('sets, reads back through REPO_CREDENTIALS, and stores ciphertext only', async () => {
    const res = await http().put('/api/projects/p1/repo-token').send({ token: `  ${MARKER}  ` }).expect(200);
    expect(res.body).toEqual({ repoTokenSet: true });
    expect(await creds.getToken(TEAM, 'p1')).toBe(MARKER);
    const blob = await stored();
    expect(blob).toMatch(/^v1:/);
    expect(blob).not.toContain(MARKER);
    expect((await http().get('/api/projects/p1').expect(200)).body.repoTokenSet).toBe(true);
    const list = (await http().get('/api/projects').expect(200)).body as Array<{ id: string; repoTokenSet: boolean }>;
    expect(list.find((p) => p.id === 'p1')?.repoTokenSet).toBe(true);
  });

  it('overwrites with a fresh ciphertext', async () => {
    const before = await stored();
    await http().put('/api/projects/p1/repo-token').send({ token: 'github_pat_second' }).expect(200);
    expect(await stored()).not.toBe(before);
    expect(await creds.getToken(TEAM, 'p1')).toBe('github_pat_second');
  });

  it('scopes by team: another team neither sees, reads nor deletes it', async () => {
    expect(await creds.getToken(OTHER, 'p1')).toBeNull();
    expect(await stored(OTHER)).toBeNull();
    current.teamId = OTHER;
    try {
      expect((await http().get('/api/projects/p1').expect(200)).body.repoTokenSet).toBe(false);
      await http().delete('/api/projects/p1/repo-token').expect(200); // clears only its own project of the same id
    } finally {
      current.teamId = TEAM;
    }
    expect(await creds.getToken(TEAM, 'p1')).toBe('github_pat_second');
  });

  it('deletes', async () => {
    expect((await http().delete('/api/projects/p1/repo-token').expect(200)).body).toEqual({ repoTokenSet: false });
    expect(await stored()).toBeNull();
    expect(await creds.getToken(TEAM, 'p1')).toBeNull();
    expect((await http().get('/api/projects/p1').expect(200)).body.repoTokenSet).toBe(false);
  });

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['inner space', 'abc def'],
    ['control character', 'abc\u0007def'],
    ['newline', 'abc\ndef'],
    ['too long', 'a'.repeat(256)],
    ['url with credentials', `https://user:${MARKER}@github.com/a/b`],
    ['symbols', `${MARKER}!`],
  ])('400 for %s, and the message never echoes it', async (_n, token) => {
    const res = await http().put('/api/projects/p1/repo-token').send({ token }).expect(400);
    expect(JSON.stringify(res.body)).not.toContain(token.trim() || 'never-matches');
    expect(await creds.getToken(TEAM, 'p1')).toBeNull();
  });

  it('400 for a missing or non-string token', async () => {
    await http().put('/api/projects/p1/repo-token').send({}).expect(400);
    await http().put('/api/projects/p1/repo-token').send({ token: 12345 }).expect(400);
  });

  it('404 for an unknown project', async () => {
    expect((await http().put('/api/projects/nope/repo-token').send({ token: MARKER }).expect(404)).body.message).toBe('Project not found.');
    expect((await http().delete('/api/projects/nope/repo-token').expect(404)).body.message).toBe('Project not found.');
  });

  it('503 without FORGER_SECRET, and getToken returns null instead of throwing', async () => {
    await http().put('/api/projects/p1/repo-token').send({ token: MARKER }).expect(200);
    secretMissing = true;
    try {
      const res = await http().put('/api/projects/p1/repo-token').send({ token: MARKER }).expect(503);
      expect(res.body.message).toBe('Repository tokens cannot be stored: FORGER_SECRET is not set.');
      expect(await creds.getToken(TEAM, 'p1')).toBeNull();
    } finally {
      secretMissing = false;
    }
    await http().delete('/api/projects/p1/repo-token').expect(200);
  });

  it('getToken returns null for a corrupted blob', async () => {
    await db.update(projects).set({ repoTokenEncrypted: 'v1:AAAA:BBBB:CCCC' }).where(eq(projects.teamId, TEAM));
    expect(await creds.getToken(TEAM, 'p1')).toBeNull();
    await http().delete('/api/projects/p1/repo-token').expect(200);
  });

  it('never leaks the token in any response body, header, error or log line', async () => {
    const seen: string[] = [];
    const record = (res: request.Response) => seen.push(JSON.stringify(res.body), res.text ?? '', JSON.stringify(res.headers));
    const send = async (r: request.Test) => record(await r);
    const url = `https://user:${MARKER}@github.com/a/b`;
    await send(http().put('/api/projects/p1/repo-token').send({ token: MARKER }));
    await send(http().get('/api/projects'));
    await send(http().get('/api/projects/p1'));
    await send(http().get('/api/projects/nope'));
    await send(http().put('/api/projects/p1/repo-token').send({ token: `${MARKER} bad` }));
    await send(http().put('/api/projects/p1/repo-token').send({ token: url }));
    await send(http().put('/api/projects/p1/repo-token').send({ token: { nested: MARKER } }));
    await send(http().put('/api/projects/nope/repo-token').send({ token: MARKER }));
    await send(http().put('/api/projects/p1/repo-token').set('content-type', 'application/json').send(`{"token":"${MARKER}`)); // malformed JSON
    secretMissing = true;
    await send(http().put('/api/projects/p1/repo-token').send({ token: MARKER }));
    await send(http().get('/api/projects/p1'));
    secretMissing = false;
    // A corrupted stored value logs a warning; it must not carry the blob or the token.
    await db.update(projects).set({ repoTokenEncrypted: 'v1:AAAA:BBBB:CCCC' }).where(eq(projects.teamId, TEAM));
    await creds.getToken(TEAM, 'p1');
    await send(http().delete('/api/projects/p1/repo-token'));
    await send(http().delete('/api/projects/nope/repo-token'));

    expect(seen.length).toBeGreaterThan(20);
    for (const text of [...seen, ...logs]) {
      expect(text).not.toContain(MARKER);
      expect(text).not.toContain('MARKER0123456789');
    }
    expect(logs.some((l) => l.includes('could not be decrypted'))).toBe(true); // the capture works
  });
});
