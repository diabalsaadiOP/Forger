// Shared helpers for DB-backed tests against the LIVE Neon and Aura databases.
// The safety rules from docs/backend-agents.md are enforced here in code; do not re-implement them.
import { register } from './test-registry.js';
import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import neo4j from 'neo4j-driver';
import { Client } from 'pg';
import { validateEnv, type Env } from '../src/config/env.js';
import { Neo4jService } from '../src/graph/neo4j.service.js';

const SCHEMA_NAME = /^test_[a-z][a-z0-9]*_[a-z0-9]{8}$/;

function randomSuffix(): string {
  return randomBytes(6).toString('hex').slice(0, 8);
}

/** Loads backend/.env into process.env (real environment variables win). Safe to call repeatedly. */
export function loadTestEnv(): Env {
  try {
    process.loadEnvFile('.env'); // cwd is backend/ for `npm test`
  } catch {
    // no .env file: rely on the real environment
  }
  return validateEnv(process.env);
}

/** Throws unless `name` is a throwaway schema created by `createTestDatabase`. Guards every DROP. */
export function assertTestSchemaName(name: string): void {
  if (!name.startsWith('test_') || !SCHEMA_NAME.test(name)) {
    throw new Error(`Refusing to touch schema "${name}": only test_<service>_<8 chars> schemas may be dropped`);
  }
}

/** Throws unless a Cypher delete is scoped to one test run (`$testRun`) and is not an unscoped delete. */
export function assertScopedDelete(cypher: string): void {
  if (!/\bDELETE\b/i.test(cypher)) return;
  if (!cypher.includes('$testRun') || !/testRun\s*:\s*\$testRun|testRun\s*=\s*\$testRun/.test(cypher)) {
    throw new Error('Refusing an unscoped Neo4j delete: match nodes by testRun = $testRun');
  }
}

export type TestDatabase = {
  /** `test_<service>_<8 random chars>`; the tables below live only here. */
  schemaName: string;
  /** Drizzle on a single pinned connection whose search_path is the test schema. Use your real tables with it. */
  db: NodePgDatabase;
  /** Drops ONLY the test schema (after re-checking its name) and closes the connection. Call in afterAll. */
  teardown: () => Promise<void>;
};

/**
 * Creates a throwaway schema, creates every table found in `schema` (your `<service>.schema.ts` exports,
 * `import * as schema from './x.schema.js'`) inside it, and points the connection at it.
 * Never touches `public`. Drop it with `teardown()`.
 */
export async function createTestDatabase(service: string, schema: Record<string, unknown>): Promise<TestDatabase> {
  if (!/^[a-z][a-z0-9]*$/.test(service)) throw new Error('service must be lowercase letters and digits, e.g. "projects"');
  const env = loadTestEnv();
  const schemaName = `test_${service}_${randomSuffix()}`;
  assertTestSchemaName(schemaName);
  register('schema', schemaName); // swept after the run even if this suite dies before its teardown

  // One Client, not a Pool: session state (search_path) must stay on one connection.
  // Use Neon's direct endpoint, never the pooler: the pooler shares server connections between clients, so a
  // session-level SET search_path leaks to other users of the pool (it left every pooled connection pointing at
  // a dropped test schema, which broke queries on `public`).
  const client = new Client({ connectionString: env.DATABASE_URL.replace('-pooler', ''), connectionTimeoutMillis: 10_000 });
  await client.connect();
  const teardown = async () => {
    try {
      assertTestSchemaName(schemaName);
      await client.query('RESET search_path');
      await client.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    } finally {
      await client.end();
    }
  };
  try {
    await client.query(`CREATE SCHEMA "${schemaName}"`);
    await client.query(`SET search_path TO "${schemaName}"`);
    // drizzle-kit renders the DDL for tables declared in the public schema; search_path puts them in the test schema.
    const { generateDrizzleJson, generateMigration } = await import('drizzle-kit/api-postgres');
    const ddl = await generateMigration(await generateDrizzleJson({}), await generateDrizzleJson(schema));
    for (const statement of ddl) await client.query(statement);
  } catch (error) {
    await teardown();
    throw error;
  }
  return { schemaName, db: drizzle({ client }), teardown };
}

export type TestGraph = {
  /** Put this on EVERY node the test creates: `CREATE (n:Project {teamId: $teamId, testRun: $testRun})`. */
  testRun: string;
  /** A team id for test nodes (use it as `teamId` in `graph.read/write`). */
  teamId: string;
  /** The real service, connected to Aura. */
  graph: Neo4jService;
  /** Deletes the nodes tagged with this run's testRun, and every node of this run's own unique test team. Call in afterAll. */
  cleanup: () => Promise<void>;
};

/**
 * Creates a tag for this test run and a `Neo4jService` wired to Aura. Always call `cleanup()` in afterAll.
 * With `FORGER_TEST_GRAPH=off` (when Aura is unreachable) the graph is a no-op: reads return nothing and writes vanish, so only the specs
 * that assert graph contents fail. Never use it to claim the graph works.
 */
export function createTestGraph(service: string): TestGraph {
  const env = loadTestEnv();
  const testRun = `${service}-${randomSuffix()}`;
  const teamId = `test-${testRun}`;
  register('team', teamId);
  if (process.env.FORGER_TEST_GRAPH === 'off') {
    const off = { read: async () => [], write: async () => undefined, onModuleDestroy: async () => undefined } as unknown as Neo4jService;
    return { testRun, teamId, graph: off, cleanup: async () => undefined };
  }
  const graph = new Neo4jService(new ConfigService<Env, true>(env));
  const cleanup = async () => {
    const cypher = 'MATCH (n {testRun: $testRun}) DETACH DELETE n';
    assertScopedDelete(cypher);
    // Services write nodes that carry no testRun tag (the pipeline's Artifact and Decision nodes). The test team id is unique to
    // this run, so deleting by it is safe, but only when it still has the exact generated shape.
    const teamCypher = 'MATCH (n {teamId: $teamId}) DETACH DELETE n';
    if (!/^test-[a-z0-9]+-[0-9a-f]{8}$/.test(teamId) || !teamCypher.includes('$teamId')) throw new Error(`Refusing to delete the nodes of team "${teamId}"`);
    const driver = neo4j.driver(env.NEO4J_URI, neo4j.auth.basic(env.NEO4J_USERNAME, env.NEO4J_PASSWORD));
    try {
      await driver.executeQuery(cypher, { testRun }, { database: env.NEO4J_DATABASE });
      await driver.executeQuery(teamCypher, { teamId }, { database: env.NEO4J_DATABASE });
    } finally {
      await driver.close();
      await graph.onModuleDestroy();
    }
  };
  return { testRun, teamId, graph, cleanup };
}
