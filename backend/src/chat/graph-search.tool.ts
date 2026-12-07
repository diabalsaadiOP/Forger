import { tool } from 'ai';
import { z } from 'zod';
import type { GraphSearchResult } from './graph-search.service.js';

const MAX_RESULTS = 5;
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

type Searcher = { search(projectId: string, q: string, limit: number): Promise<GraphSearchResult[]> };

/** Short string shown to the user in the tool_call event. */
export const displayResult = (results: GraphSearchResult[], note?: string) =>
  clip(results.length ? `${results.length} results: ${results.map((r) => r.title).join('; ')}` : (note ?? 'no results'), 200);

/**
 * The model's only tool. It runs the fixed parameterised search of GraphSearchService (the team comes from CurrentTeam
 * inside it); the model chooses just the keyword. Everything it returns is bounded data, wrapped in <graph_data>.
 * `used` collects what the model saw, for the sources.
 */
export function graphSearchTool(searcher: Searcher, projectId: string, used: GraphSearchResult[]) {
  return tool({
    description: 'Search the knowledge graph (past runs, decisions, artifacts of this team) by a short keyword query.',
    inputSchema: z.object({ query: z.string().min(1).max(200) }),
    execute: async ({ query }) => {
      try {
        const results = (await searcher.search(projectId, query, MAX_RESULTS)).slice(0, MAX_RESULTS).map((r) => ({
          kind: r.kind,
          id: clip(r.id, 100),
          title: clip(r.title, 200),
          summary: clip(r.summary, 400),
          projectId: clip(r.projectId, 100),
        }));
        used.push(...results);
        return { data: `<graph_data>\n${JSON.stringify(results)}\n</graph_data>`, results };
      } catch {
        // Neo4j down (or any search failure): the model continues without the graph.
        return { data: '<graph_data>[]</graph_data>', note: 'The knowledge graph is unavailable right now; answer without it and say so.', results: [] };
      }
    },
  });
}
