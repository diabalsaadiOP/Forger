import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { clip, dataBlock, SourceCollector, SUMMARY_MAX, TITLE_MAX, type ChatSource } from './chat-sources.js';
import type { GraphSearchResult } from './graph-search.service.js';

export const MAX_RESULTS = 8;

export type ProjectItem = { id: string; name: string; repoUrl: string; status: string };

export type ChatToolDeps = {
  searchGraph: (query: string, limit: number) => Promise<GraphSearchResult[]>;
  /** id to name, to label results with their project. */
  projectNames: Map<string, string>;
  /** Present only in the workspace chat. */
  listProjects?: () => Promise<ProjectItem[]>;
  collector: SourceCollector;
};

/** Short string shown to the user in the tool_call event. */
export const displayResult = (titles: string[], note?: string) =>
  clip(titles.length ? `${titles.length} results: ${titles.join('; ')}` : (note ?? 'no results'), 200);

/** What the model is shown for one source: its number to cite, and bounded data. */
const shown = (s: ChatSource) => ({ cite: s.n, kind: s.kind, title: s.title, ...(s.summary ? { summary: s.summary } : {}), ...(s.projectName ? { project: s.projectName } : {}) });

const UNAVAILABLE = 'The knowledge graph is unavailable right now; answer without it and say so.';

/**
 * The model's tools. They run fixed parameterised queries (the team comes from CurrentTeam inside the services); the model only
 * chooses a keyword. Each result becomes a numbered source in `collector`, and the model is shown that number to cite.
 */
export function chatTools({ searchGraph, projectNames, listProjects, collector }: ChatToolDeps): ToolSet {
  const graph_search = tool({
    description: 'Search the knowledge graph (past runs, decisions and artifacts of this team) by a short keyword query. Results are numbered: cite them as [n].',
    inputSchema: z.object({ query: z.string().min(1).max(200) }),
    execute: async ({ query }) => {
      try {
        const found = (await searchGraph(query, MAX_RESULTS)).slice(0, MAX_RESULTS);
        const items = found.flatMap((r) => {
          const source = collector.add({
            kind: r.kind,
            id: String(r.id),
            title: clip(String(r.title), TITLE_MAX),
            summary: clip(String(r.summary ?? ''), SUMMARY_MAX),
            projectId: r.projectId || undefined,
            projectName: projectNames.get(r.projectId),
            runId: r.runId || undefined,
          });
          return source ? [source] : [];
        });
        return { data: dataBlock(items.map(shown)), titles: items.map((s) => s.title) };
      } catch {
        // Neo4j down (or any search failure): the model continues without the graph and no source is added.
        return { data: dataBlock([]), titles: [] as string[], note: UNAVAILABLE };
      }
    },
  });
  if (!listProjects) return { graph_search };

  const list_projects = tool({
    description: "List the team's projects (name, repository, status). Each project is numbered: cite it as [n].",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        const items = (await listProjects()).flatMap((p) => {
          const source = collector.add({ kind: 'project', id: p.id, title: p.name, summary: `${p.repoUrl} (${p.status})`, projectId: p.id, projectName: p.name });
          return source ? [source] : [];
        });
        return { data: dataBlock(items.map(shown)), titles: items.map((s) => s.title) };
      } catch {
        return { data: dataBlock([]), titles: [] as string[], note: 'The project list is unavailable right now; answer without it and say so.' };
      }
    },
  });
  return { graph_search, list_projects };
}
