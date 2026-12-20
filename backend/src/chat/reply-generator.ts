import type { ChatSource } from './chat-sources.js';
import type { ToolCall } from './chat.types.js';

export type ReplyProject = { id: string; name: string; repoUrl: string; personaId: string; personaName: string; personaSummary: string };
export type ReplyHistoryMessage = { role: 'user' | 'assistant'; text: string };

export type ReplyInput = {
  /** The message being answered. */
  text: string;
  role: string;
  modelId: string;
  signal: AbortSignal;
  /** The user allowed a web search for this message. */
  webSearch?: boolean;
  teamId: string;
  project: ReplyProject;
  /** Last 20 messages of the conversation, oldest first; the last one is the message being answered. */
  history: ReplyHistoryMessage[];
};
export type ReplyEvent =
  | { type: 'tool_call'; toolCall: ToolCall }
  | { type: 'token'; text: string }
  | { type: 'sources'; sources: ChatSource[] };

/** Produces an assistant reply as a stream of events. Must stop promptly when `signal` aborts. */
export interface ReplyGenerator {
  generate(input: ReplyInput): AsyncIterable<ReplyEvent>;
}
export const REPLY_GENERATOR = Symbol('REPLY_GENERATOR');
