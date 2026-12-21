import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import neo4j from 'neo4j-driver';
import { Client } from 'pg';
import { loadTestEnv } from './db-test-utils.js';
import { REGISTRY_DIR, SCHEMA_PATTERN, TEAM_PATTERN, runFile } from './test-registry.js';

/**
 * Vitest globalSetup: after every run (and at the start of the next one, for runs that died) it drops the test schemas and clears the test
 * graph teams that the tests registered but did not clean themselves. Only names with the exact generated shape are ever touched.
 */
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'; // exists but is not ours
  }
};

async function sweep(file: string): Promise<void> {
  const items = readFileSync(file, 'utf8')
    .split('\n')
    .map((l) => l.trim().split(' '))
    .filter((p): p is [string, string] => p.length === 2);
  const schemas = [...new Set(items.filter(([k, n]) => k === 'schema' && SCHEMA_PATTERN.test(n)).map(([, n]) => n))];
  const teams = [...new Set(items.filter(([k, n]) => k === 'team' && TEAM_PATTERN.test(n)).map(([, n]) => n))];
  let ok = true;
  if (schemas.length) {
    const client = new Client({ connectionString: loadTestEnv().DATABASE_URL.replace('-pooler', ''), connectionTimeoutMillis: 10_000 });
    try {
      await client.connect();
      for (const name of schemas) await client.query(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
    } catch (error) {
      ok = false;
      console.warn(`[test cleanup] could not drop ${schemas.length} test schema(s): ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await client.end().catch(() => undefined);
    }
  }
  if (teams.length) {
    const env = loadTestEnv();
    const driver = neo4j.driver(env.NEO4J_URI, neo4j.auth.basic(env.NEO4J_USERNAME, env.NEO4J_PASSWORD), { connectionTimeout: 10_000 });
    try {
      for (const teamId of teams) await driver.executeQuery('MATCH (n {teamId: $teamId}) DETACH DELETE n', { teamId }, { database: env.NEO4J_DATABASE });
    } catch (error) {
      ok = false;
      console.warn(`[test cleanup] could not clear ${teams.length} test graph team(s): ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await driver.close().catch(() => undefined);
    }
  }
  if (ok) rmSync(file, { force: true }); // a failed sweep keeps its list for the next run
}

export default async function setup(): Promise<() => Promise<void>> {
  // leftovers of earlier runs that died (their process is gone)
  if (existsSync(REGISTRY_DIR)) {
    for (const name of readdirSync(REGISTRY_DIR)) {
      const pid = Number(name.split('-')[0]);
      if (Number.isInteger(pid) && !alive(pid)) await sweep(join(REGISTRY_DIR, name));
    }
  }
  process.env.FORGER_TEST_RUN = `${process.pid}-${randomBytes(3).toString('hex')}`; // the workers inherit it
  // projects created without a GitHub repo get a local git folder: in tests it is a temp directory, never the developer's ~/forger-projects
  const projectsDir = mkdtempSync(join(tmpdir(), 'forger-test-projects-'));
  process.env.FORGER_PROJECTS_DIR = projectsDir;
  return async () => {
    rmSync(projectsDir, { recursive: true, force: true });
    if (existsSync(runFile())) await sweep(runFile());
  };
}
