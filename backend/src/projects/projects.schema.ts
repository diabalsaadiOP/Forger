import { pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

export const projects = pgTable(
  'projects',
  {
    teamId: text('team_id').notNull(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    repoUrl: text('repo_url').notNull(),
    personaId: text('persona_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.id] })],
);
