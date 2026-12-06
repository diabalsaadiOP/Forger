import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import neo4j, { type Driver, type ManagedTransaction } from 'neo4j-driver';
import type { Env } from '../config/env.js';

const TX_TIMEOUT_MS = 15_000;

/** Converts neo4j Integers to numbers (in arrays and plain objects) so results are plain JSON. */
function toNative(value: unknown): unknown {
  if (neo4j.isInt(value)) return value.inSafeRange() ? value.toNumber() : value.toString();
  if (Array.isArray(value)) return value.map(toNative);
  if (value && typeof value === 'object' && value.constructor === Object) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toNative(v)]));
  }
  return value;
}

/**
 * Neo4j Aura access. The Cypher must be a fixed string that uses `$teamId`
 * (every node and query carries the team); `teamId` is injected into the parameters.
 * Never build Cypher from request strings: pass values as parameters.
 *
 *   const rows = await neo4j.read<{ id: string }>(teamId, 'MATCH (p:Project {teamId: $teamId}) RETURN p.id AS id');
 */
@Injectable()
export class Neo4jService implements OnModuleDestroy {
  private readonly logger = new Logger(Neo4jService.name);
  private readonly driver: Driver;
  private readonly database: string;

  constructor(config: ConfigService<Env, true>) {
    this.database = config.get('NEO4J_DATABASE', { infer: true });
    this.driver = neo4j.driver(
      config.get('NEO4J_URI', { infer: true }),
      neo4j.auth.basic(config.get('NEO4J_USERNAME', { infer: true }), config.get('NEO4J_PASSWORD', { infer: true })),
      { connectionTimeout: 5_000, maxTransactionRetryTime: 5_000, connectionAcquisitionTimeout: 5_000 },
    );
  }

  read<T = Record<string, unknown>>(teamId: string, cypher: string, params: Record<string, unknown> = {}): Promise<T[]> {
    return this.run<T>('READ', teamId, cypher, params);
  }

  write<T = Record<string, unknown>>(teamId: string, cypher: string, params: Record<string, unknown> = {}): Promise<T[]> {
    return this.run<T>('WRITE', teamId, cypher, params);
  }

  /** Connectivity check for health: resolves, or rejects when Aura is unreachable. */
  async ping(): Promise<void> {
    await this.driver.executeQuery('RETURN 1', {}, { database: this.database, routing: 'READ' });
  }

  async onModuleDestroy(): Promise<void> {
    await this.driver.close().catch((e: unknown) => this.logger.error('Unable to close the Neo4j driver', String(e)));
  }

  private async run<T>(mode: 'READ' | 'WRITE', teamId: string, cypher: string, params: Record<string, unknown>): Promise<T[]> {
    if (!teamId) throw new Error('Neo4jService: teamId is required');
    if (!cypher.includes('$teamId')) throw new Error('Neo4jService: Cypher must be scoped with $teamId');
    if ('teamId' in params) throw new Error('Neo4jService: do not pass teamId in params, pass it as the first argument');
    const session = this.driver.session({ database: this.database });
    try {
      const work = async (tx: ManagedTransaction) => (await tx.run(cypher, { ...params, teamId })).records;
      const records =
        mode === 'READ'
          ? await session.executeRead(work, { timeout: TX_TIMEOUT_MS })
          : await session.executeWrite(work, { timeout: TX_TIMEOUT_MS });
      return records.map((r) => toNative(r.toObject()) as T);
    } finally {
      await session.close();
    }
  }
}
