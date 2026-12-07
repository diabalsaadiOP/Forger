import { Injectable, Logger } from '@nestjs/common';
import { Neo4jService } from '../graph/neo4j.service.js';
import type { GraphHit } from './agents.js';

export const GRAPH_TIMEOUT_MS = 3_000;

// Fixed Cypher: values only as parameters. Nodes carry teamId, projectId, runId, title, summary, kind (chat graph search reads them).
const UPSERT_RUN = `
MERGE (r:Run {id: $id, teamId: $teamId})
SET r.projectId = $projectId, r.runId = $id, r.request = $request, r.title = $title, r.summary = $summary,
    r.status = $status, r.branch = $branch, r.kind = 'run', r.updatedAt = timestamp()`;

const UPSERT_ARTIFACT = `
MERGE (a:Artifact {id: $id, teamId: $teamId})
SET a.projectId = $projectId, a.runId = $runId, a.title = $title, a.summary = $summary, a.kind = $kind, a.updatedAt = timestamp()
WITH a
MATCH (r:Run {id: $runId, teamId: $teamId})
MERGE (r)-[:PRODUCED]->(a)`;

const UPSERT_DECISION = `
MERGE (d:Decision {id: $id, teamId: $teamId})
SET d.projectId = $projectId, d.runId = $runId, d.title = $title, d.summary = $summary, d.kind = 'decision', d.updatedAt = timestamp()
WITH d
MATCH (r:Run {id: $runId, teamId: $teamId})
MERGE (r)-[:DECIDED]->(d)`;

const DELETE_DECISION = `MATCH (d:Decision {id: $id, teamId: $teamId}) DETACH DELETE d`;

const SEARCH = `
MATCH (n:Decision|Artifact {teamId: $teamId})
WHERE coalesce(n.runId, '') <> $runId
  AND (toLower(coalesce(n.title, '')) CONTAINS toLower($q) OR toLower(coalesce(n.summary, '')) CONTAINS toLower($q))
RETURN CASE WHEN n:Decision THEN 'decision' ELSE 'artifact' END AS kind, coalesce(n.title, '') AS title, coalesce(n.summary, '') AS summary
ORDER BY title LIMIT 5`;

export type GraphRunInfo = {
  id: string;
  projectId: string;
  request: string;
  status: string;
  branch: string;
};
export type ArtifactKind = 'plan' | 'patch' | 'test-report' | 'review';

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('graph timed out')), GRAPH_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Best-effort knowledge graph writes for runs: capped at GRAPH_TIMEOUT_MS, a failure never fails a run. */
@Injectable()
export class RunGraph {
  private readonly logger = new Logger(RunGraph.name);

  constructor(private readonly graph: Neo4jService) {}

  private async safe(what: string, work: () => Promise<unknown>): Promise<boolean> {
    try {
      await withTimeout(work());
      return true;
    } catch (error) {
      this.logger.warn(`${what} not saved to the graph: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  syncRun(teamId: string, r: GraphRunInfo): Promise<boolean> {
    const title = r.request.slice(0, 120);
    return this.safe(`Run ${r.id}`, () =>
      this.graph.write(teamId, UPSERT_RUN, {
        id: r.id,
        projectId: r.projectId,
        request: r.request,
        title,
        summary: `${r.status} · ${r.branch}`,
        status: r.status,
        branch: r.branch,
      }),
    );
  }

  saveArtifact(teamId: string, run: { id: string; projectId: string }, kind: ArtifactKind, title: string, summary: string): Promise<boolean> {
    return this.safe(`Artifact ${run.id}-${kind}`, () =>
      this.graph.write(teamId, UPSERT_ARTIFACT, {
        id: `${run.id}-${kind}`,
        projectId: run.projectId,
        runId: run.id,
        title: title.slice(0, 200),
        summary: summary.slice(0, 600),
        kind,
      }),
    );
  }

  saveDecision(teamId: string, run: { id: string; projectId: string }, decision: { title: string; text: string } | undefined): Promise<boolean> {
    if (!decision) return this.safe(`Decision ${run.id}`, () => this.graph.write(teamId, DELETE_DECISION, { id: `${run.id}-decision` }));
    return this.safe(`Decision ${run.id}`, () =>
      this.graph.write(teamId, UPSERT_DECISION, {
        id: `${run.id}-decision`,
        projectId: run.projectId,
        runId: run.id,
        title: decision.title.slice(0, 200),
        summary: decision.text.slice(0, 600),
      }),
    );
  }

  /** The Architect's graph_search tool: fixed query, team and bounded results, errors become "no results". */
  async search(teamId: string, runId: string, q: string): Promise<GraphHit[]> {
    try {
      return await withTimeout(this.graph.read<GraphHit>(teamId, SEARCH, { q: q.slice(0, 80), runId }));
    } catch (error) {
      this.logger.warn(`graph_search failed: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }
}
