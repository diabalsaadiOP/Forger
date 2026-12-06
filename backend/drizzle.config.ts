import { defineConfig } from 'drizzle-kit';

try {
  process.loadEnvFile('.env');
} catch {
  // no .env file: rely on the real environment
}

// Each service owns `src/<service>/<service>.schema.ts`; this glob picks all of them up.
// `db:generate` writes SQL to ./drizzle. `db:migrate` applies it to DATABASE_URL (the orchestrator runs it, agents never do).
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/**/*.schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
});
