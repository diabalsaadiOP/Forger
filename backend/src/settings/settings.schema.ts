import { boolean, index, jsonb, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';

/** One table for all five settings tabs. `project_id` is null for team scope. Config shapes: see board/settings.md. */
export const settingsItems = pgTable(
  'settings_items',
  {
    id: text('id').primaryKey(),
    teamId: text('team_id').notNull(),
    projectId: text('project_id'),
    kind: text('kind').notNull(), // 'skills' | 'mcp' | 'personas' | 'roles' | 'models'
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    detail: text('detail'),
    enabled: boolean('enabled'), // null = the row cannot be switched on or off
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // NULLS NOT DISTINCT so two team rows (project_id null) with the same name are a duplicate too.
    unique('settings_items_scope_name_uq').on(t.teamId, t.kind, t.name, t.projectId).nullsNotDistinct(),
    index('settings_items_team_kind_idx').on(t.teamId, t.kind),
  ],
);
export type SettingsRow = typeof settingsItems.$inferSelect;
