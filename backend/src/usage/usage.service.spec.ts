import { createTestDatabase, type TestDatabase } from '../../test/db-test-utils.js';
import * as usageSchema from './usage.schema.js';
import { UsageService } from './usage.service.js';

const call = (o: Partial<Parameters<UsageService['record']>[0]> = {}) => ({ teamId: 't1', projectId: 'p1', runId: 'run-1', source: 'dev' as const, model: 'm', inputTokens: 100, outputTokens: 50, totalTokens: 150, ...o });

describe('UsageService (test schema in the live database)', () => {
  let t: TestDatabase;
  let usage: UsageService;

  beforeAll(async () => {
    t = await createTestDatabase('usage', { ...usageSchema });
    usage = new UsageService(t.db as never);
  }, 60_000);
  afterAll(() => t?.teardown(), 60_000);

  it('adds up per run (per agent) and per project, and keeps teams apart', async () => {
    await usage.record(call({ source: 'architect' }));
    await usage.record(call({ source: 'architect', inputTokens: 10, outputTokens: 5, totalTokens: 15 })); // the persona check
    await usage.record(call({ source: 'dev' }));
    await usage.record(call({ runId: 'run-2', source: 'qa' }));
    await usage.record(call({ runId: null, source: 'chat', inputTokens: 7, outputTokens: 3, totalTokens: 10 })); // a project chat reply
    await usage.record(call({ projectId: 'p2', runId: 'run-3' }));
    await usage.record(call({ teamId: 't2', runId: 'run-1' })); // another team's run with the same id

    const run = await usage.forRun('t1', 'run-1');
    expect(run.bySource.map((s) => [s.source, s.calls, s.totalTokens])).toEqual([['architect', 2, 165], ['dev', 1, 150]]);
    expect(run.total).toEqual({ inputTokens: 210, outputTokens: 105, totalTokens: 315, calls: 3 });

    const project = await usage.forProject('t1', 'p1');
    expect(project.bySource.map((s) => s.source)).toEqual(['architect', 'dev', 'qa', 'chat']);
    expect(project.total).toMatchObject({ calls: 5, totalTokens: 315 + 150 + 10 });
    expect(project.runs.map((r) => [r.runId, r.totalTokens])).toEqual([['run-2', 150], ['run-1', 315]]); // newest first, chat has no run
    expect((await usage.forProject('t1', 'p2')).total.calls).toBe(1);
    expect((await usage.forRun('t2', 'run-1')).total.calls).toBe(1);
    expect((await usage.forProject('t1', 'nobody')).total).toEqual({ inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0 });
  });

  it('never throws: a database failure is swallowed and nonsense numbers are stored as zero', async () => {
    await expect(new UsageService({ insert: () => { throw new Error('db down'); } } as never).record(call())).resolves.toBeUndefined();
    await usage.record(call({ projectId: 'odd', runId: 'run-9', inputTokens: Number.NaN, outputTokens: -5, totalTokens: Number.POSITIVE_INFINITY }));
    expect((await usage.forRun('t1', 'run-9')).total).toEqual({ inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 1 });
  });
});
