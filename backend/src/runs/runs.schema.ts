import { integer, jsonb, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import type { RunPlan, RunResult, RunStage, RunStatus } from './runs.types.js';

export const runs = pgTable(
  'runs',
  {
    teamId: text('team_id').notNull(),
    id: text('id').notNull(), // run-<n>
    projectId: text('project_id').notNull(), // no foreign key across services
    request: text('request').notNull(),
    status: text('status').$type<RunStatus>().notNull(),
    stage: text('stage').notNull(),
    branch: text('branch').notNull(),
    personaName: text('persona_name').notNull(),
    startedBy: text('started_by').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    stages: jsonb('stages').$type<RunStage[]>().notNull(),
    notice: text('notice'),
    plan: jsonb('plan').$type<RunPlan>(),
    result: jsonb('result').$type<RunResult>(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.id] })],
);

/** One row per team: the last allocated run number, bumped atomically so concurrent starts never collide. */
export const runCounters = pgTable('run_counters', {
  teamId: text('team_id').primaryKey(),
  last: integer('last').notNull(),
});
