import { appendFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Every throwaway thing a test creates in the live databases (a Postgres schema, a graph team) is written down here, so a run that dies
// before its afterAll (a crash, a timeout, a lost connection) still gets cleaned: test/global-cleanup.ts sweeps what is listed.

export const REGISTRY_DIR = join(tmpdir(), 'forger-test-registry');
/** `test_<service>_<8 hex>`: the only schema names ever dropped. */
export const SCHEMA_PATTERN = /^test_[a-z0-9]+_[a-z0-9]{8}$/;
/** `test-<service>-<8 hex>`: the only graph teams ever cleared. */
export const TEAM_PATTERN = /^test-[a-z0-9]+-[0-9a-f]{8}$/;

/** One file per run: `<pid of the run>-<random>.log`, a line per item: `schema <name>` or `team <id>`. */
export const runFile = () => join(REGISTRY_DIR, `${process.env.FORGER_TEST_RUN ?? `${process.pid}-adhoc`}.log`);

export function register(kind: 'schema' | 'team', name: string): void {
  try {
    mkdirSync(REGISTRY_DIR, { recursive: true });
    appendFileSync(runFile(), `${kind} ${name}\n`);
  } catch {
    // writing the list must never break a test
  }
}
