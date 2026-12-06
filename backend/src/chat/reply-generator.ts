import type { ToolCall } from './chat.types.js';

export type ReplyInput = { text: string; role: string; modelId: string; signal: AbortSignal };
export type ReplyEvent =
  | { type: 'tool_call'; toolCall: ToolCall }
  | { type: 'token'; text: string }
  | { type: 'sources'; sources: string[] };

/** Produces an assistant reply as a stream of events. Must stop promptly when `signal` aborts. */
export interface ReplyGenerator {
  generate(input: ReplyInput): AsyncIterable<ReplyEvent>;
}
export const REPLY_GENERATOR = Symbol('REPLY_GENERATOR');
