// Seeds the sample data the frontend mocks show. Run with `npm run db:seed` after `npm run db:migrate`.
// Every seed is idempotent (insert ... on conflict do nothing), so running it again is safe.
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { seed as seedChat } from './chat/seed.js';
import { seed as seedProjects } from './projects/seed.js';
import { seed as seedSettings } from './settings/seed.js';

try {
  process.loadEnvFile('.env');
} catch {
  // no .env file: rely on the real environment
}

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set. Set it in backend/.env.');

// Direct endpoint (not the pooler): this is a one-off script, it needs no connection scaling.
const pool = new Pool({ connectionString: url.replace('-pooler', ''), max: 1 });
try {
  const db = drizzle({ client: pool });
  await seedSettings(db);
  await seedProjects(db);
  await seedChat(db);
  console.log('Seeded settings, projects and runs, and the sample chat.');
} finally {
  await pool.end();
}
