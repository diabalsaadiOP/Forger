import { pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

export const projects = pgTable(
  'projects',
  {
    teamId: text('team_id').notNull(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    repoUrl: text('repo_url').notNull(),
    personaId: text('persona_id').notNull(),
    // AES-256-GCM blob from crypto/secret-box.ts; never selected into a view or response.
    repoTokenEncrypted: text('repo_token_encrypted'),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.id] })],
);
