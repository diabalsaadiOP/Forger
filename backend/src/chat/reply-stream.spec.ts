import { APICallError, simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { SourceCollector } from './chat-sources.js';
import type { ReplyEvent } from './reply-generator.js';
import { streamReply } from './reply-stream.js';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
const answer = () => ({
  stream: simulateReadableStream({
    chunks: [{ type: 'text-start' as const, id: 't' }, { type: 'text-delta' as const, id: 't', delta: 'Hello' }, { type: 'text-end' as const, id: 't' }, { type: 'finish' as const, finishReason: { unified: 'stop' as const, raw: undefined }, usage }],
  }) as ReadableStream<any>,
});
const err = (statusCode: number) => new APICallError({ message: 'x', url: 'https://x', requestBodyValues: {}, statusCode, isRetryable: false });

/** A model that fails with `errors` (one per call) and then answers. */
const flakyModel = (errors: APICallError[]) => {
  let n = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      if (n < errors.length) throw errors[n++];
      return answer();
    },
  });
};

async function collect(model: MockLanguageModelV4, signal = new AbortController().signal, retryDelaysMs = [5, 5], onUsage?: (u: unknown) => void) {
  const events: ReplyEvent[] = [];
  const collector = new SourceCollector();
  try {
    for await (const e of streamReply({ model, system: 's', history: [{ role: 'user', text: 'q' }], text: 'q', tools: {}, collector, signal, retryDelaysMs, ...(onUsage ? { onUsage } : {}) })) events.push(e);
  } catch (error) {
    return { events, error };
  }
  return { events, error: undefined };
}

describe('streamReply provider retry', () => {
  it('rides out a short overload before the first token, and the user sees one clean answer', async () => {
    const model = flakyModel([err(503), err(503)]);
    const { events, error } = await collect(model);
    expect(error).toBeUndefined();
    expect(model.doStreamCalls).toHaveLength(3);
    expect(events.filter((e) => e.type === 'token').map((e) => (e as { text: string }).text).join('')).toBe('Hello');
  });

  it('gives up after the short budget and throws the provider error', async () => {
    const model = flakyModel([err(503), err(503), err(503), err(503)]);
    const { error } = await collect(model);
    expect(error).toBeDefined();
    expect(model.doStreamCalls).toHaveLength(3);
  });

  it('does not retry an error that waiting cannot fix', async () => {
    const model = flakyModel([err(400)]);
    const { error } = await collect(model);
    expect(error).toBeDefined();
    expect(model.doStreamCalls).toHaveLength(1);
  });

  it('stops at once when the request is aborted during the wait', async () => {
    const ac = new AbortController();
    const model = flakyModel([err(503), err(503)]);
    setTimeout(() => ac.abort(), 20);
    const started = Date.now();
    const { events } = await collect(model, ac.signal, [10_000]);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(events).toEqual([]);
    expect(model.doStreamCalls).toHaveLength(1);
  });

  it('reports the tokens of a finished reply once (only the successful attempt), and nothing for a failed one', async () => {
    const seen: unknown[] = [];
    await collect(flakyModel([err(503)]), undefined, [5, 5], (u) => seen.push(u));
    expect(seen).toEqual([{ inputTokens: 1, outputTokens: 1, totalTokens: 2 }]);
    const failed: unknown[] = [];
    await collect(flakyModel([err(400)]), undefined, [5, 5], (u) => failed.push(u));
    expect(failed).toEqual([]);
  });
});
