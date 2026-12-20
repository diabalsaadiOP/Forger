import { index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * One row per successful model call (a whole tool loop counts as one call): an append-only ledger.
 * No foreign keys: projects and runs belong to other services, and deleting a project deletes its rows.
 * shortcut: a call that fails reports no usage from the provider, so its tokens are not counted; the totals are a floor, not a bill.
 */
export const tokenUsage = pgTable(
  'token_usage',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    teamId: text('team_id').notNull(),
    projectId: text('project_id'), // null = a workspace chat that was not scoped to a project
    runId: text('run_id'), // null for chat
    source: text('source').notNull(), // 'architect' | 'dev' | 'qa' | 'review' | 'chat'
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    totalTokens: integer('total_tokens').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('token_usage_project_idx').on(t.teamId, t.projectId), index('token_usage_run_idx').on(t.teamId, t.runId)],
);
