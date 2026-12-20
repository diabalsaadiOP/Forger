import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * The project's knowledge: uploaded documents, and the approved Business, Authenticity and Design documents (one row each, versioned).
 * No foreign keys: projects belong to another service, and deleting a project deletes its rows.
 */
export const projectDocs = pgTable(
  'project_docs',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    teamId: text('team_id').notNull(),
    projectId: text('project_id').notNull(),
    kind: text('kind').notNull(), // 'upload' | 'business' | 'authenticity' | 'design'
    title: text('title').notNull(),
    content: text('content').notNull(),
    version: integer('version').notNull().default(1),
    /** Design only: the approved screens, as inert HTML documents. */
    screens: jsonb('screens').$type<{ name: string; html: string }[]>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('project_docs_project_idx').on(t.teamId, t.projectId),
    // a project has at most one document of each foundation kind; uploads are many
    uniqueIndex('project_docs_foundation_idx')
      .on(t.teamId, t.projectId, t.kind)
      .where(sql`${t.kind} <> 'upload'`),
  ],
);
