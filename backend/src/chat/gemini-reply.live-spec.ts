// Live check, run by hand: LIVE_AI=1 npx vitest run --config ./vitest.config.ts --dir src/chat gemini-reply.live (the default include does not match this file name). One Google call, no database.
import { ConfigService } from '@nestjs/config';
import { ModelRegistry } from '../ai/model-registry.js';
import { GeminiReplyGenerator } from './gemini-reply.generator.js';
import type { ReplyEvent } from './reply-generator.js';

describe.skipIf(!process.env.LIVE_AI)('GeminiReplyGenerator (live)', () => {
  it('streams a real reply and may call graph_search', async () => {
    const registry = new ModelRegistry(new ConfigService({ GOOGLE_GENERATIVE_AI_API_KEY: process.env.GOOGLE_GENERATIVE_AI_API_KEY }) as never);
    const graph = {
      search: async () => [{ kind: 'decision', id: 'd1', title: 'ADR-019 idle timeout', summary: 'Sessions get a 30-minute sliding idle timeout.', projectId: 'hr-app' }],
    };
    const gen = new GeminiReplyGenerator(registry, graph as never);
    const events: ReplyEvent[] = [];
    for await (const e of gen.generate({
      text: 'Did any other project decide on a session idle timeout? Check the knowledge graph.',
      role: 'architect',
      modelId: 'gemini-3.5-flash-lite',
      signal: new AbortController().signal,
      teamId: 't',
      project: { id: 'client-portal', name: 'Client Portal', repoUrl: 'https://github.com/optimum/client-portal', personaId: 'p', personaName: 'Fullstack', personaSummary: 'Ships features end to end.' },
      history: [{ role: 'user', text: 'Did any other project decide on a session idle timeout? Check the knowledge graph.' }],
    })) {
      events.push(e);
    }
    const tokens = events.filter((e) => e.type === 'token');
    const text = tokens.map((e) => (e.type === 'token' ? e.text : '')).join('');
    process.stderr.write(`LIVE tokens: ${tokens.length}\nLIVE text: ${text}\nLIVE other events: ${JSON.stringify(events.filter((e) => e.type !== 'token'))}\n`);
    expect(tokens.length).toBeGreaterThan(0);
  }, 120_000);
});
