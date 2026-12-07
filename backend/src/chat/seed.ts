import type { Database } from '../database/database.js';
import { cannedReply } from './canned-reply.generator.js';
import { conversations, messages } from './chat.schema.js';

// Same sample data as getChat in frontend/src/lib/api/mock.ts (client-portal). Idempotent. Never run against `public` from tests.
const TEAM_ID = 'optimum'; // shortcut: the single hard-coded team of CurrentTeam, follow it when real auth lands
const CONVERSATION_ID = 'seed-client-portal-chat';

export async function seed(db: Database): Promise<void> {
  await db
    .insert(conversations)
    .values({
      id: CONVERSATION_ID,
      teamId: TEAM_ID,
      projectId: 'client-portal',
      title: 'How is session expiry handled?',
      createdAt: new Date('2026-05-01T09:00:00Z'),
      updatedAt: new Date('2026-05-01T09:01:00Z'),
    })
    .onConflictDoNothing();
  await db
    .insert(messages)
    .values([
      {
        id: 'seed-m1',
        teamId: TEAM_ID,
        conversationId: CONVERSATION_ID,
        role: 'user',
        text: 'How is session expiry handled today, and did any other project solve idle timeouts already?',
        position: 1,
        createdAt: new Date('2026-05-01T09:00:00Z'),
      },
      {
        id: 'seed-m2',
        teamId: TEAM_ID,
        conversationId: CONVERSATION_ID,
        role: 'assistant',
        text: cannedReply.text,
        speaker: 'Architect · Claude Sonnet',
        toolCalls: cannedReply.toolCalls,
        sources: cannedReply.legacySources,
        position: 2,
        createdAt: new Date('2026-05-01T09:01:00Z'),
      },
    ])
    .onConflictDoNothing();
}
