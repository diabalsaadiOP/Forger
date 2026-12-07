import { stepCountIs, streamText, type LanguageModel, type ToolSet } from 'ai';
import { aiCallOptions } from '../ai/model-registry.js';
import { clip, type SourceCollector } from './chat-sources.js';
import { displayResult } from './chat-tools.js';
import type { ReplyEvent, ReplyHistoryMessage } from './reply-generator.js';

export const MAX_STEPS = 6;

// Old answers carry [n] markers that referred to the numbering of their own request; the model must not reuse them.
const stripMarkers = (t: string) => t.replace(/[ \t]?\[\d{1,3}(?:[ \t]*,[ \t]*\d{1,3})*\]/g, '');

/**
 * Streams one model reply with tools and maps the SDK stream to ReplyEvents. The last event is `sources`: the sources the
 * tools produced in this request (not yet marked cited; ChatService does that on the final text), or none when nothing was found.
 */
export async function* streamReply(opts: {
  model: LanguageModel;
  system: string;
  history: ReplyHistoryMessage[];
  text: string;
  tools: ToolSet;
  collector: SourceCollector;
  signal: AbortSignal;
}): AsyncGenerator<ReplyEvent> {
  const { signal } = opts;
  const messages = opts.history.filter((m) => m.text.trim()).map((m) => ({ ...m, text: m.role === 'assistant' ? stripMarkers(m.text) : m.text }));
  while (messages[0]?.role === 'assistant') messages.shift();
  if (messages.at(-1)?.role !== 'user') messages.push({ role: 'user', text: opts.text });
  const result = streamText({
    model: opts.model,
    system: opts.system,
    messages: messages.map((m) => ({ role: m.role, content: m.text })),
    tools: opts.tools,
    stopWhen: stepCountIs(MAX_STEPS),
    onError: () => undefined, // errors arrive as 'error' parts below
    ...aiCallOptions(signal),
  });
  const inputs = new Map<string, string>();
  try {
    for await (const part of result.fullStream) {
      if (signal.aborted) return;
      if (part.type === 'text-delta') {
        if (part.text) yield { type: 'token', text: part.text };
      } else if (part.type === 'tool-call') {
        inputs.set(part.toolCallId, clip(String((part.input as { query?: string } | undefined)?.query ?? ''), 200));
      } else if (part.type === 'tool-result') {
        const out = part.output as { titles?: string[]; note?: string };
        yield { type: 'tool_call', toolCall: { name: part.toolName, input: inputs.get(part.toolCallId) ?? '', result: displayResult(out.titles ?? [], out.note) } };
      } else if (part.type === 'tool-error') {
        yield { type: 'tool_call', toolCall: { name: part.toolName, input: inputs.get(part.toolCallId) ?? '', result: 'failed' } };
      } else if (part.type === 'error') {
        throw part.error;
      } else if (part.type === 'abort') {
        return;
      }
    }
  } catch (error) {
    if (signal.aborted) return;
    throw error;
  }
  if (signal.aborted) return;
  const sources = opts.collector.sources;
  if (sources.length) yield { type: 'sources', sources };
}
