import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { Env } from '../config/env.js';

/**
 * Global: any service injects the database with `@InjectDrizzle() private readonly db: Database`
 * (import `Database` as a type from `database/database.js`). No `forFeature`, no schema registration:
 * import your own tables from `<service>.schema.ts` and use the query builder.
 * The first-party module watches pool errors and closes the pool on shutdown.
 */
@Global()
@Module({
  imports: [
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const pool = new Pool({
          connectionString: config.get('DATABASE_URL', { infer: true }),
          max: 10,
          connectionTimeoutMillis: 5_000, // a down database errors instead of hanging
          idleTimeoutMillis: 30_000,
          statement_timeout: 15_000,
        });
        return { db: drizzle({ client: pool }) };
      },
    }),
  ],
})
export class DatabaseModule {}
