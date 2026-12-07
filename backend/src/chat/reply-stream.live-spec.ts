// Live check, run by hand (about 2 model calls, gemini-3.5-flash-lite only, a stub graph with two nodes, no database):
//   LIVE_AI=1 npx vitest run --config ./vitest.config.ts --dir src/chat reply-stream.live
import { ConfigService } from '@nestjs/config';
import { ModelRegistry } from '../ai/model-registry.js';
import { buildWorkspacePrompt } from './chat-prompt.js';
import { applyCitations, SourceCollector } from './chat-sources.js';
import { chatTools } from './chat-tools.js';
import type { GraphSearchResult } from './graph-search.service.js';
import type { ReplyEvent } from './reply-generator.js';
import { streamReply } from './reply-stream.js';

try {
  process.loadEnvFile('.env'); // cwd is backend/; real environment variables win
} catch {
  // no .env file
}

describe.skipIf(!process.env.LIVE_AI)('workspace reply with sources (live)', () => {
  it('cites [1] and [2] that match the sources the server computed', async () => {
    const registry = new ModelRegistry(new ConfigService({ GOOGLE_GENERATIVE_AI_API_KEY: process.env.GOOGLE_GENERATIVE_AI_API_KEY }) as never);
    const nodes: GraphSearchResult[] = [
      { kind: 'decision', id: 'adr-019', title: 'ADR-019 idle timeout', summary: 'Sessions get a 30-minute sliding idle timeout.', projectId: 'hr-app', runId: 'run-97' },
      { kind: 'run', id: 'run-97', title: 'Add idle timeout to the HR app', summary: 'Implemented the sliding refresh guard and its config.', projectId: 'hr-app', runId: 'run-97' },
    ];
    const collector = new SourceCollector();
    const names = new Map([['hr-app', 'HR app']]);
    const events: ReplyEvent[] = [];
    const question = 'Did any project already solve session idle timeouts? Search the knowledge graph and cite what you find.';
    for await (const e of streamReply({
      model: registry.languageModel('gemini-3.5-flash-lite'),
      system: buildWorkspacePrompt({ teamName: 'Optimum Partners', projectNames: ['HR app'] }),
      history: [{ role: 'user', text: question }],
      text: question,
      tools: chatTools({ searchGraph: async () => nodes, projectNames: names, collector }),
      collector,
      signal: new AbortController().signal,
    }))
      events.push(e);
    const raw = events.flatMap((e) => (e.type === 'token' ? [e.text] : [])).join('');
    const found = events.find((e) => e.type === 'sources');
    const sources = found?.type === 'sources' ? found.sources : [];
    const final = applyCitations(raw, sources);
    process.stderr.write(`LIVE tool calls: ${JSON.stringify(events.filter((e) => e.type === 'tool_call'))}\nLIVE raw text: ${raw}\nLIVE final text: ${final.text}\nLIVE sources: ${JSON.stringify(final.sources)}\n`);
    expect(sources.map((s) => s.id)).toEqual(['adr-019', 'run-97']);
    expect(final.sources.some((s) => s.cited)).toBe(true);
    expect(final.sources[0]!.href).toBe('/projects/hr-app/runs/run-97');
  }, 120_000);
});
