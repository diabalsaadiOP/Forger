import { Injectable } from '@nestjs/common';
import { stepCountIs, streamText } from 'ai';
import { aiCallOptions, ModelRegistry } from '../ai/model-registry.js';
import { buildSystemPrompt } from './chat-prompt.js';
import { GraphSearchService, type GraphSearchResult } from './graph-search.service.js';
import { clip, displayResult, graphSearchTool } from './graph-search.tool.js';
import type { ReplyEvent, ReplyGenerator, ReplyInput } from './reply-generator.js';

/** Streams a real model reply (Gemini through the AI SDK) and maps the SDK stream to ReplyEvents. */
@Injectable()
export class GeminiReplyGenerator implements ReplyGenerator {
  constructor(
    private readonly models: ModelRegistry,
    private readonly graph: GraphSearchService,
  ) {}

  async *generate({ text, role, modelId, signal, project, history }: ReplyInput): AsyncGenerator<ReplyEvent> {
    const used: GraphSearchResult[] = [];
    const messages = history.filter((m) => m.text.trim());
    while (messages[0]?.role === 'assistant') messages.shift();
    if (messages.at(-1)?.role !== 'user') messages.push({ role: 'user', text });

    const result = streamText({
      model: this.models.languageModel(modelId),
      system: buildSystemPrompt({ role, project, graphSearch: true }),
      messages: messages.map((m) => ({ role: m.role, content: m.text })),
      tools: { graph_search: graphSearchTool(this.graph, project.id, used) },
      stopWhen: stepCountIs(4),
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
          const out = part.output as { results?: GraphSearchResult[]; note?: string };
          yield { type: 'tool_call', toolCall: { name: part.toolName, input: inputs.get(part.toolCallId) ?? '', result: displayResult(out.results ?? [], out.note) } };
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
    if (used.length) yield { type: 'sources', sources: [...new Set(used.map((r) => `${r.kind} ${r.title}`))] };
  }
}
