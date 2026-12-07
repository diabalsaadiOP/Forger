import type { ChatSource } from './chat-sources.js';

// Mirrors ToolCall and ChatMessage in frontend/src/lib/api/types.ts.
export type ToolCall = { name: string; input: string; result: string };
export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  speaker?: string;
  toolCalls?: ToolCall[];
  /** Structured since the workspace chat; rows stored earlier hold plain strings. */
  sources?: (ChatSource | string)[];
};
