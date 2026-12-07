import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { Neo4jService } from '../graph/neo4j.service.js';
import { SandboxService } from '../sandbox/sandbox.service.js';

const CHECK_TIMEOUT_MS = 3_000;

type Probe = { status: 'up' } | { status: 'down'; error: string };

/** Never rejects: a hung or failing dependency becomes `down`. The error is the class name only (no connection details). */
async function probe(check: () => Promise<unknown>): Promise<Probe> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      check(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), CHECK_TIMEOUT_MS);
      }),
    ]);
    return { status: 'up' };
  } catch (e) {
    const error = e instanceof Error && e.message === 'timeout' ? 'timeout' : ((e as Error)?.constructor?.name ?? 'Error');
    return { status: 'down', error };
  } finally {
    clearTimeout(timer);
  }
}

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly graph: Neo4jService,
    private readonly sandbox: SandboxService,
  ) {}

  @Get()
  @ApiOkResponse({ description: 'Service and both databases are up' })
  @ApiServiceUnavailableResponse({ description: 'A database is down (same body, status "error")' })
  async check() {
    const [postgres, neo4j, sandbox] = await Promise.all([
      probe(() => this.db.execute(sql`select 1`)),
      probe(() => this.graph.ping()),
      this.sandbox.status(),
    ]);
    // The sandbox is informational: a missing runtime or image never makes the overall health fail.
    const ok = postgres.status === 'up' && neo4j.status === 'up';
    const body = { status: ok ? 'ok' : 'error', uptime: process.uptime(), timestamp: new Date().toISOString(), postgres, neo4j, sandbox };
    if (!ok) throw new ServiceUnavailableException(body);
    return body;
  }
}
