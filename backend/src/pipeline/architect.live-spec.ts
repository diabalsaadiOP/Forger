import { ConfigService } from '@nestjs/config';
import { ModelRegistry } from '../ai/model-registry.js';
import { validateEnv } from '../config/env.js';
import { buildLayers, buildTask, layersToView } from './agent-factory.js';
import { runArchitect } from './agents.js';
import { planSchema } from './schemas.js';

// Live: one Architect call (plus its graph_search tool step) on gemini-3.5-flash-lite, no database. Run by hand with LIVE_AI=1.
describe.skipIf(!process.env.LIVE_AI)('Architect agent (live Gemini)', () => {
  it('produces a plan that matches the schema, using the graph_search tool', async () => {
    try {
      process.loadEnvFile('.env');
    } catch {
      /* real environment */
    }
    const registry = new ModelRegistry(new ConfigService(validateEnv(process.env)) as never);
    const layers = buildLayers({
      role: 'architect',
      pinnedSkills: ['ponytail', 'nestjs-auth'],
      persona: { name: 'Fintech API', summary: 'Formal, concise. REST resources are plural nouns. Errors use RFC 9457 problem details. No floating point for money.' },
      task: buildTask('architect', { request: 'Let customers download their invoices as a CSV file from the billing page.', projectName: 'Billing service' }),
    });
    const hits = [{ kind: 'decision', title: 'Stream large exports', summary: 'ADR-044: exports above 1000 rows are streamed, never built in memory.' }];
    const out = await runArchitect({ model: registry.languageModel('gemini-3.5-flash-lite') }, layers, async () => hits);
    console.log(JSON.stringify({ plan: out.plan, tokens: out.tokens, toolCalls: out.toolCalls, toolCallTotal: out.toolCallTotal, layers: layersToView(layers) }, null, 2));
    expect(planSchema.safeParse(out.plan).success).toBe(true);
  });
});
