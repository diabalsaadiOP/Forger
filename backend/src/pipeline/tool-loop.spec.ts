import { tool } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';
import { generateWithTools } from './agents.js';

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const schema = z.object({ summary: z.string() });

/** A model that calls write_file when it is offered tools and no schema, and answers JSON when it is held to the schema. */
function fakeModel() {
  const seen: { tools: number; json: boolean }[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (o) => {
      const json = o.responseFormat?.type === 'json';
      seen.push({ tools: o.tools?.length ?? 0, json });
      const afterTool = o.prompt.some((m) => m.role === 'tool');
      if (json) return { content: [{ type: 'text', text: '{"summary":"done"}' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
      if (!afterTool) return { content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'write_file', input: '{"path":"a.ts"}' }], finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage, warnings: [] };
      return { content: [{ type: 'text', text: 'I wrote a.ts' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
    },
  });
  return { model, seen };
}

describe('generateWithTools: where the task goes', () => {
  const run = async (splitStructured: boolean) => {
    const seen: { system: string; user: string }[] = [];
    const model = new MockLanguageModelV4({
      doGenerate: async (o) => {
        const text = (m: { role: string; content: unknown }) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content));
        seen.push({ system: o.prompt.filter((m) => m.role === 'system').map(text).join('\n'), user: o.prompt.filter((m) => m.role === 'user').map(text).join('\n') });
        return { content: [{ type: 'text', text: '{"summary":"x"}' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
      },
    });
    const tools = { write_file: tool({ description: 'w', inputSchema: z.object({ path: z.string() }), execute: async () => 'ok' }) };
    await generateWithTools({ model, splitStructured }, { system: 'RULES', task: 'TASK-WITH-PLAN', prompt: 'go', tools, steps: 2, schema }).catch(() => undefined);
    return seen;
  };
  it('Gemini keeps the task in the system prompt; the other models get it as the user message and are asked again when they call no tool', async () => {
    const gemini = await run(false);
    expect(gemini[0]!.system).toContain('TASK-WITH-PLAN');
    const other = await run(true);
    expect(other[0]!.system).toBe('RULES');
    expect(other[0]!.user).toContain('TASK-WITH-PLAN');
    expect(other[0]!.user).toContain('your next action must be a tool call');
    expect(other[1]!.user).toContain('answered without calling any tool'); // the model called none: one blunt second try
  });
});

describe('generateWithTools', () => {
  it('a model that cannot take tools and a schema together runs the tool loop first, then answers the schema', async () => {
    const written: string[] = [];
    const tools = { write_file: tool({ description: 'write', inputSchema: z.object({ path: z.string() }), execute: async ({ path }) => (written.push(path), 'ok') }) };
    const { model, seen } = fakeModel();
    const { result } = await generateWithTools({ model, splitStructured: true }, { system: 's', prompt: 'do it', tools, steps: 4, schema });
    expect(written).toEqual(['a.ts']); // the tool really ran
    expect(result.output).toEqual({ summary: 'done' });
    expect(seen[0]).toEqual({ tools: 1, json: false }); // the loop is not held to the schema
    expect(seen.at(-1)).toEqual({ tools: 0, json: true }); // the answer is
    expect(result.totalUsage.totalTokens).toBe(45); // 3 requests x 15 tokens
  });

  it('with tools and a schema in one request (Gemini) it stays one loop', async () => {
    const { model, seen } = fakeModel();
    const tools = { write_file: tool({ description: 'write', inputSchema: z.object({ path: z.string() }), execute: async () => 'ok' }) };
    await generateWithTools({ model }, { system: 's', prompt: 'do it', tools, steps: 4, schema }).catch(() => undefined);
    expect(seen[0]).toEqual({ tools: 1, json: true });
  });

  it('without tools it is a single structured request for every model', async () => {
    const { model, seen } = fakeModel();
    const { result } = await generateWithTools({ model, splitStructured: true }, { system: 's', prompt: 'p', steps: 4, schema });
    expect(seen).toEqual([{ tools: 0, json: true }]);
    expect(result.output).toEqual({ summary: 'done' });
  });
});
