import { z } from 'zod';

export const roleSchema = z.enum(['architect', 'dev', 'qa', 'review']);

export const sendMessageSchema = z.object({
  role: roleSchema,
  modelId: z.string().min(1).max(100),
  text: z.string().trim().min(1, 'Message is empty').max(4000, 'Message is longer than 4000 characters'),
  /** Continue this earlier conversation (from the thread list) instead of the latest one. */
  conversationId: z.string().min(1).max(100).optional(),
  /** Start a new conversation instead of continuing the latest one. */
  newConversation: z.boolean().optional(),
  /** The user allows a web search for this message (off unless they ask for it). */
  webSearch: z.boolean().optional(),
});
export type SendMessage = z.infer<typeof sendMessageSchema>;

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1, 'q is required').max(200, 'q is longer than 200 characters'),
  limit: z.coerce.number().int().min(1).max(25).default(10),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

export const workspaceSendSchema = z.object({
  modelId: z.string().min(1).max(100),
  text: z.string().trim().min(1, 'Message is empty').max(4000, 'Message is longer than 4000 characters'),
  projectId: z.string().min(1).max(200).optional(),
  newConversation: z.boolean().optional(),
  conversationId: z.string().min(1).max(100).optional(),
  webSearch: z.boolean().optional(),
});
export type WorkspaceSend = z.infer<typeof workspaceSendSchema>;

/** Saves what a chat answer found into a project's memory. */
export const saveToProjectSchema = z.object({ projectId: z.string().min(1).max(200) });
export type SaveToProject = z.infer<typeof saveToProjectSchema>;
