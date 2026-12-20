import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createTestDatabase, type TestDatabase } from '../../test/db-test-utils.js';
import * as schema from './foundation.schema.js';
import { FoundationService, MAX_UPLOADS_PER_PROJECT } from './foundation.service.js';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('FoundationService (test schema in the live database)', () => {
  let t: TestDatabase;
  const writes: { cypher: string; params: Record<string, unknown> }[] = [];
  let graphDown = false;
  let docs: FoundationService;

  beforeAll(async () => {
    t = await createTestDatabase('foundation', { ...schema });
    const graph = { write: async (_team: string, cypher: string, params: Record<string, unknown>) => (graphDown ? Promise.reject(new Error('graph down')) : void writes.push({ cypher, params })) };
    docs = new FoundationService(t.db as never, graph as never);
  }, 60_000);
  afterAll(() => t?.teardown(), 60_000);

  it('stores an upload as text, lists it without surprises, and adds it to the graph', async () => {
    const d = await docs.upload('t1', 'p1', 'C:\\x\\brief.md', bytes('# Brief\nFor hotel receptionists in Amman.'));
    expect(d).toMatchObject({ kind: 'upload', title: 'brief.md', status: 'none', version: 1 });
    expect((await docs.list('t1', 'p1')).map((x) => x.title)).toEqual(['brief.md']);
    expect(await docs.list('t2', 'p1')).toEqual([]); // another team sees nothing
    expect(await docs.list('t1', 'other')).toEqual([]);
    expect(writes.at(-1)!.params).toMatchObject({ id: `doc-p1-${d.id}`, projectId: 'p1', kind: 'upload', title: 'brief.md' });
    expect(String(writes.at(-1)!.params.summary)).toContain('receptionists');
  });

  it('a foundation document is one row per kind: saving again replaces it and bumps the version', async () => {
    const a = await docs.saveFoundation('t1', 'p1', 'business', 'Business', 'v1 text');
    const b = await docs.saveFoundation('t1', 'p1', 'business', 'Business', 'v2 text');
    expect(b.id).toBe(a.id);
    expect(b).toMatchObject({ version: 2, content: 'v2 text', status: 'approved' });
    const business = (await docs.list('t1', 'p1')).filter((x) => x.kind === 'business');
    expect(business).toHaveLength(1);
    await docs.saveFoundation('t1', 'p2', 'business', 'Business', 'other project'); // same kind, another project: its own row
    expect((await docs.list('t1', 'p2')).length).toBe(1);
  });

  it('removes uploads only; a foundation document and an unknown id are refused', async () => {
    const up = await docs.upload('t1', 'p3', 'a.txt', bytes('hello'));
    const found = await docs.saveFoundation('t1', 'p3', 'design', 'Design', 'x');
    await expect(docs.removeUpload('t1', 'p3', found.id)).rejects.toBeInstanceOf(BadRequestException);
    await expect(docs.removeUpload('t1', 'p3', 999_999)).rejects.toBeInstanceOf(NotFoundException);
    await expect(docs.removeUpload('t2', 'p3', up.id)).rejects.toBeInstanceOf(NotFoundException); // not another team's
    await docs.removeUpload('t1', 'p3', up.id);
    expect((await docs.list('t1', 'p3')).map((x) => x.kind)).toEqual(['design']);
    await expect(docs.get('t1', 'p3', up.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('caps the uploads per project', async () => {
    for (let i = 0; i < MAX_UPLOADS_PER_PROJECT; i++) await docs.upload('t1', 'full', `f${i}.txt`, bytes(`doc ${i}`));
    await expect(docs.upload('t1', 'full', 'one-more.txt', bytes('x'))).rejects.toThrow(/can hold/);
  });

  it('a graph outage never fails an upload or an approval', async () => {
    graphDown = true;
    try {
      await expect(docs.upload('t1', 'p4', 'ok.md', bytes('still saved'))).resolves.toMatchObject({ title: 'ok.md' });
      await expect(docs.saveFoundation('t1', 'p4', 'authenticity', 'Authenticity', 'x')).resolves.toMatchObject({ version: 1 });
    } finally {
      graphDown = false;
    }
  });
});
