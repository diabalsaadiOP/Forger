// Runs against live Neon and Aura, inside a throwaway schema and a tagged node. See db-test-utils.ts.
import { integer, pgTable, text } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { assertScopedDelete, assertTestSchemaName, createTestDatabase, createTestGraph } from './db-test-utils.js';

const widgets = pgTable('widgets', { id: integer().primaryKey(), teamId: text('team_id').notNull() });

describe('safety guards', () => {
  it('only accepts test_ schemas', () => {
    expect(() => assertTestSchemaName('public')).toThrow();
    expect(() => assertTestSchemaName('test_')).toThrow();
    expect(() => assertTestSchemaName('test_foo_x; drop')).toThrow();
    expect(() => assertTestSchemaName('test_projects_ab12cd34')).not.toThrow();
  });

  it('refuses unscoped Neo4j deletes', () => {
    expect(() => assertScopedDelete('MATCH (n) DETACH DELETE n')).toThrow();
    expect(() => assertScopedDelete('MATCH (n {teamId: $testRun}) DELETE n')).toThrow();
    expect(() => assertScopedDelete('MATCH (n {testRun: $testRun}) DETACH DELETE n')).not.toThrow();
    expect(() => assertScopedDelete('MATCH (n) RETURN n')).not.toThrow();
  });
});

describe('live helpers', () => {
  it('creates tables in a throwaway schema, drops it, never touches public', async () => {
    const t = await createTestDatabase('foundation', { widgets });
    try {
      await t.db.insert(widgets).values({ id: 1, teamId: 'a' });
      expect(await t.db.select().from(widgets)).toEqual([{ id: 1, teamId: 'a' }]);
      const where = await t.db.execute(sql`select table_schema from information_schema.tables where table_name = 'widgets'`);
      // drizzle-orm@rc types execute() as an array, but node-postgres returns a QueryResult with `rows`
      const rows = (where as unknown as { rows: { table_schema: string }[] }).rows;
      expect(rows.map((r) => r.table_schema)).toEqual([t.schemaName]);
    } finally {
      await t.teardown();
    }
  });

  it('writes a tagged node and cleans only it up', async () => {
    const g = createTestGraph('foundation');
    try {
      await g.graph.write(g.teamId, 'CREATE (n:TestNode {teamId: $teamId, testRun: $testRun})', { testRun: g.testRun });
      const rows = await g.graph.read<{ c: number }>(g.teamId, 'MATCH (n:TestNode {teamId: $teamId, testRun: $testRun}) RETURN count(n) AS c', { testRun: g.testRun });
      expect(rows[0].c).toBe(1);
    } finally {
      await g.cleanup();
    }
  });

  it('rejects Cypher without $teamId', async () => {
    const g = createTestGraph('foundation');
    try {
      await expect(g.graph.read(g.teamId, 'MATCH (n) RETURN n LIMIT 1')).rejects.toThrow(/teamId/);
    } finally {
      await g.cleanup();
    }
  });
});
