import { searchTerms } from './graph-search.service.js';
import { CannedReplyGenerator, cannedReply, chunkText } from './canned-reply.generator.js';
import { searchQuerySchema, sendMessageSchema } from './chat.schemas.js';
import type { ReplyEvent } from './reply-generator.js';
import { sseFrame } from './sse.js';

const base = { teamId: 't', history: [], project: { id: 'p', name: 'P', repoUrl: 'https://x/y', personaId: 'a', personaName: 'A', personaSummary: 's' } };

async function collect(iter: AsyncIterable<ReplyEvent>): Promise<ReplyEvent[]> {
  const out: ReplyEvent[] = [];
  for await (const e of iter) out.push(e);
  return out;
}

describe('sendMessageSchema', () => {
  const ok = { role: 'architect', modelId: 'claude-sonnet', text: '  hello  ' };
  it('trims the text', () => expect(sendMessageSchema.parse(ok).text).toBe('hello'));
  it('rejects blank, whitespace-only and over-long text', () => {
    expect(sendMessageSchema.safeParse({ ...ok, text: '   ' }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ ...ok, text: 'x'.repeat(4001) }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ ...ok, text: 'x'.repeat(4000) }).success).toBe(true);
  });
  it('rejects an unknown role and a missing model', () => {
    expect(sendMessageSchema.safeParse({ ...ok, role: 'ceo' }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ ...ok, modelId: '' }).success).toBe(false);
  });
});

describe('searchQuerySchema', () => {
  it('defaults the limit to 10 and coerces strings', () => {
    expect(searchQuerySchema.parse({ q: 'x' }).limit).toBe(10);
    expect(searchQuerySchema.parse({ q: 'x', limit: '5' }).limit).toBe(5);
  });
  it('rejects empty q, long q and out-of-range limits', () => {
    expect(searchQuerySchema.safeParse({ q: ' ' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'x'.repeat(201) }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'x', limit: '26' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'x', limit: '0' }).success).toBe(false);
  });
});

describe('sseFrame', () => {
  it('frames an event with single-line JSON, even when the text has newlines', () => {
    expect(sseFrame('token', { text: 'a\nb' })).toBe('event: token\ndata: {"text":"a\\nb"}\n\n');
  });
});

describe('CannedReplyGenerator', () => {
  const gen = new CannedReplyGenerator();
  gen.delayMs = 0;

  it('chunks text so that joining restores it', () => {
    expect(chunkText(cannedReply.text).join('')).toBe(cannedReply.text);
  });

  it('emits tool calls, then tokens, then sources', async () => {
    const events = await collect(gen.generate({ text: 'q', role: 'architect', modelId: 'm', ...base, signal: new AbortController().signal }));
    const types = events.map((e) => e.type);
    expect(types.slice(0, 3)).toEqual(['tool_call', 'tool_call', 'tool_call']);
    expect(types.at(-1)).toBe('sources');
    const text = events.flatMap((e) => (e.type === 'token' ? [e.text] : [])).join('');
    expect(text).toBe(cannedReply.text);
  });

  it('stops when the signal aborts', async () => {
    const abort = new AbortController();
    const seen: ReplyEvent[] = [];
    for await (const e of gen.generate({ text: 'q', role: 'architect', modelId: 'm', ...base, signal: abort.signal })) {
      seen.push(e);
      if (seen.length === 4) abort.abort();
    }
    expect(seen).toHaveLength(4);
  });
});

describe('searchTerms', () => {
  it('lowercases, splits on punctuation, drops one-letter words and repeats', () => {
    expect(searchTerms('503 Health-Readiness checks, health a')).toEqual(['503', 'health', 'readiness', 'checks']);
  });
  it('keeps non-latin words and caps the count', () => {
    expect(searchTerms('انتهاء الجلسة')).toEqual(['انتهاء', 'الجلسة']);
    expect(searchTerms('aa bb cc dd ee ff gg hh')).toHaveLength(6);
  });
  it('is empty when there is nothing usable', () => {
    expect(searchTerms('  - ? a ')).toEqual([]);
  });
});
