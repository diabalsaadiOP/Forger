import { index, integer, uniqueIndex, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// shortcut: one thread per project and team (the latest conversation, and the latest workspace one); no thread list or thread id in the API yet, add both when the UI needs several chats.
export const conversations = pgTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    teamId: text('team_id').notNull(),
    projectId: text('project_id'), // null = a workspace conversation (not tied to a project); no foreign key: projects belong to another service
    title: text('title').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('conversations_team_project_idx').on(t.teamId, t.projectId, t.updatedAt)],
);

export const messages = pgTable(
  'messages',
  {
    id: text('id').primaryKey(),
    teamId: text('team_id').notNull(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: text('role').notNull(), // 'user' | 'assistant'
    text: text('text').notNull(),
    speaker: text('speaker'),
    toolCalls: jsonb('tool_calls'),
    sources: jsonb('sources'),
    position: integer('position').notNull(), // order inside the conversation, 1-based
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('messages_conversation_position_idx').on(t.conversationId, t.position)],
);
