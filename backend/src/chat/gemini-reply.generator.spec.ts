import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { GeminiReplyGenerator } from './gemini-reply.generator.js';
import type { GraphSearchResult } from './graph-search.service.js';
import type { ReplyEvent, ReplyInput } from './reply-generator.js';

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const finish = (unified: 'stop' | 'tool-calls') => ({ type: 'finish' as const, finishReason: { unified, raw: undefined }, usage });
const textStep = (...words: string[]) => ({
  stream: simulateReadableStream({
    chunks: [
      { type: 'text-start' as const, id: 't' },
      ...words.map((delta) => ({ type: 'text-delta' as const, id: 't', delta })),
      { type: 'text-end' as const, id: 't' },
      finish('stop'),
    ],
  }),
});
const toolStep = (query: string) => ({
  stream: simulateReadableStream({
    chunks: [{ type: 'tool-call' as const, toolCallId: 'c1', toolName: 'graph_search', input: JSON.stringify({ query }) }, finish('tool-calls')],
  }),
});

const input = (signal = new AbortController().signal): ReplyInput => ({
  text: 'What about idle timeouts?',
  role: 'architect',
  modelId: 'gemini-3.5-flash-lite',
  signal,
  teamId: 't1',
  project: { id: 'client-portal', name: 'Client Portal', repoUrl: 'https://github.com/o/r', personaId: 'p', personaName: 'Fullstack', personaSummary: 'Ships.' },
  history: [
    { role: 'assistant', text: 'orphan assistant message first' },
    { role: 'user', text: 'What about idle timeouts?' },
  ],
});

const hit = (over: Partial<GraphSearchResult> = {}): GraphSearchResult => ({ kind: 'decision', id: 'd1', title: 'ADR-019', summary: 'idle timeout 30 min', projectId: 'hr', runId: 'r1', ...over });

function make(model: MockLanguageModelV4, search: (p: string, q: string, n: number) => Promise<GraphSearchResult[]> = async () => []) {
  const models = { languageModel: () => model } as never;
  return new GeminiReplyGenerator(models, { search, projectNames: async () => new Map([['hr', 'HR app']]) } as never);
}
async function collect(iter: AsyncIterable<ReplyEvent>) {
  const out: ReplyEvent[] = [];
  for await (const e of iter) out.push(e);
  return out;
}

describe('GeminiReplyGenerator', () => {
  it('streams tokens in order, drops a leading assistant message, and sends the system prompt', async () => {
    const model = new MockLanguageModelV4({ doStream: textStep('Hel', 'lo ', 'there') });
    const events = await collect(make(model).generate(input()));
    expect(events).toEqual([
      { type: 'token', text: 'Hel' },
      { type: 'token', text: 'lo ' },
      { type: 'token', text: 'there' },
    ]);
    const prompt = model.doStreamCalls[0]!.prompt;
    expect(prompt[0]).toMatchObject({ role: 'system' });
    expect(JSON.stringify(prompt[0])).toContain('Layer 1: platform rules');
    expect(prompt.filter((m) => m.role === 'assistant')).toHaveLength(0);
  });

  it('maps a tool call with bounded strings, passes the bounded results to the model, and reports sources', async () => {
    const model = new MockLanguageModelV4({ doStream: [toolStep('idle timeout'), textStep('Found it')] });
    const search = vi.fn(async () => Array.from({ length: 12 }, (_, i) => hit({ id: `d${i}`, title: `T${i} ${'x'.repeat(500)}`, summary: 's'.repeat(2000) })));
    const events = await collect(make(model, search).generate(input()));
    expect(search).toHaveBeenCalledWith('client-portal', 'idle timeout', 8);
    const call = events.find((e) => e.type === 'tool_call');
    expect(call).toMatchObject({ toolCall: { name: 'graph_search', input: 'idle timeout' } });
    if (call?.type !== 'tool_call') throw new Error('no tool call');
    expect(call.toolCall.result.length).toBeLessThanOrEqual(200);
    expect(call.toolCall.result).toMatch(/^8 results/);
    expect(events.at(-2)).toEqual({ type: 'token', text: 'Found it' });
    const last = events.at(-1);
    expect(last?.type).toBe('sources');
    if (last?.type === 'sources') {
      expect(last.sources).toHaveLength(8);
      expect(last.sources[0]).toMatchObject({ n: 1, kind: 'decision', projectName: 'HR app', href: '/projects/hr/runs/r1', cited: false });
      expect(last.sources[0]!.title.length).toBeLessThanOrEqual(200);
      expect(last.sources[0]!.summary!.length).toBeLessThanOrEqual(400);
    }
    // the second model step saw the tool result wrapped as data
    expect(JSON.stringify(model.doStreamCalls[1]!.prompt)).toContain('graph_data');
  });

  it('degrades to an empty result with a note when the graph is down', async () => {
    const model = new MockLanguageModelV4({ doStream: [toolStep('x'), textStep('ok')] });
    const events = await collect(make(model, async () => Promise.reject(new Error('neo4j down'))).generate(input()));
    const call = events.find((e) => e.type === 'tool_call');
    expect(call).toMatchObject({ toolCall: { result: expect.stringContaining('unavailable') } });
    expect(events.some((e) => e.type === 'sources')).toBe(false);
  });

  it('throws a model failure so the caller can send the error event', async () => {
    const model = new MockLanguageModelV4({
      doStream: async () => {
        throw new Error('provider exploded');
      },
    });
    await expect(collect(make(model).generate({ ...input(), signal: new AbortController().signal }))).rejects.toThrow();
  });

  it('stops promptly on abort and yields no sources', async () => {
    const model = new MockLanguageModelV4({ doStream: textStep('a', 'b', 'c', 'd', 'e') });
    const abort = new AbortController();
    const seen: ReplyEvent[] = [];
    for await (const e of make(model).generate(input(abort.signal))) {
      seen.push(e);
      abort.abort();
    }
    expect(seen).toHaveLength(1);
  });
});
