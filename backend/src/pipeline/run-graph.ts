import { Injectable, Logger } from '@nestjs/common';
import { Neo4jService } from '../graph/neo4j.service.js';
import type { GraphHit } from './agents.js';

export const GRAPH_TIMEOUT_MS = 3_000;

// Fixed Cypher: values only as parameters. Nodes carry teamId, projectId, runId, title, summary, kind (chat graph search reads them).
// The graph is connected so an agent can follow it: every Run, Artifact and Decision is IN_PROJECT; a Run PRODUCED its artifacts, DECIDED its
// decisions and FOLLOWS the project's previous run; a document is BASED_ON the documents it was written from; a Run USED the documents it read.
const UPSERT_PROJECT = `
MERGE (p:Project {id: $id, teamId: $teamId})
SET p.projectId = $id, p.kind = 'project', p.title = $name, p.name = $name, p.repoUrl = $repoUrl, p.updatedAt = timestamp()`;

const IN_PROJECT = `
MERGE (p:Project {id: $projectId, teamId: $teamId})
ON CREATE SET p.projectId = $projectId, p.kind = 'project', p.title = $projectId
MERGE (x)-[:IN_PROJECT]->(p)`;

const UPSERT_RUN = `
MERGE (x:Run {id: $id, teamId: $teamId})
ON CREATE SET x.startedAt = timestamp()
SET x.projectId = $projectId, x.runId = $id, x.request = $request, x.title = $title, x.summary = $summary,
    x.status = $status, x.branch = $branch, x.kind = 'run', x.updatedAt = timestamp()
WITH x
${IN_PROJECT}`;

/** The run before this one in the same project: the chain a later run can walk back along. */
const LINK_PREVIOUS_RUN = `
MATCH (r:Run {id: $id, teamId: $teamId})
OPTIONAL MATCH (prev:Run {teamId: $teamId, projectId: $projectId})
WHERE prev.id <> r.id AND coalesce(prev.startedAt, 0) < coalesce(r.startedAt, 0)
WITH r, prev ORDER BY prev.startedAt DESC
WITH r, collect(prev)[0] AS previous
FOREACH (p IN CASE WHEN previous IS NULL THEN [] ELSE [previous] END | MERGE (r)-[:FOLLOWS]->(p))`;

const UPSERT_ARTIFACT = `
MERGE (x:Artifact {id: $id, teamId: $teamId})
SET x.projectId = $projectId, x.runId = $runId, x.title = $title, x.summary = $summary, x.kind = $kind, x.updatedAt = timestamp()
WITH x
${IN_PROJECT}
WITH x
MATCH (r:Run {id: $runId, teamId: $teamId})
MERGE (r)-[:PRODUCED]->(x)`;

const UPSERT_DECISION = `
MERGE (x:Decision {id: $id, teamId: $teamId})
SET x.projectId = $projectId, x.runId = $runId, x.title = $title, x.summary = $summary, x.kind = 'decision', x.updatedAt = timestamp()
WITH x
${IN_PROJECT}
WITH x
MATCH (r:Run {id: $runId, teamId: $teamId})
MERGE (r)-[:DECIDED]->(x)`;

const DELETE_DECISION = `MATCH (d:Decision {id: $id, teamId: $teamId}) DETACH DELETE d`;

/** A run read the project's uploads and approved documents. */
const LINK_USED_DOCS = `
MATCH (r:Run {id: $runId, teamId: $teamId})
MATCH (d:Artifact {teamId: $teamId, projectId: $projectId}) WHERE d.kind IN ['upload', 'research', 'business', 'authenticity', 'design']
MERGE (r)-[:USED]->(d)`;

/** A run approved this document: it produced it. */
const LINK_RUN_DOC = `
MATCH (r:Run {id: $runId, teamId: $teamId})
MATCH (d:Artifact {id: $docId, teamId: $teamId})
MERGE (r)-[:PRODUCED]->(d)`;

// Idempotent repair of nodes written before the graph was connected: a Project for every projectId, and IN_PROJECT for every node.
const RELINK = `
MATCH (x:Run|Artifact|Decision {teamId: $teamId}) WHERE x.projectId IS NOT NULL AND x.projectId <> '' AND NOT (x)-[:IN_PROJECT]->(:Project)
MERGE (p:Project {id: x.projectId, teamId: x.teamId})
ON CREATE SET p.projectId = x.projectId, p.kind = 'project', p.title = x.projectId
MERGE (x)-[:IN_PROJECT]->(p)`;
const RELINK_RUN_ORDER = `
MATCH (r:Run {teamId: $teamId}) WHERE r.projectId IS NOT NULL AND NOT (r)-[:FOLLOWS]->()
OPTIONAL MATCH (prev:Run {teamId: r.teamId, projectId: r.projectId})
WHERE prev.id <> r.id AND coalesce(prev.startedAt, prev.updatedAt, 0) < coalesce(r.startedAt, r.updatedAt, 0)
WITH r, prev ORDER BY coalesce(prev.startedAt, prev.updatedAt, 0) DESC
WITH r, collect(prev)[0] AS previous
FOREACH (p IN CASE WHEN previous IS NULL THEN [] ELSE [previous] END | MERGE (r)-[:FOLLOWS]->(p))`;

// Documents already in the graph get their BASED_ON links too (a design on its authenticity and business, and so on).
const RELINK_BASIS = `
MATCH (x:Artifact {teamId: $teamId}) WHERE x.kind IN ['research', 'business', 'authenticity', 'design']
MATCH (b:Artifact {teamId: $teamId, projectId: x.projectId}) WHERE b.id <> x.id AND (
  (x.kind = 'research' AND b.kind = 'upload') OR (x.kind = 'business' AND b.kind IN ['research', 'upload']) OR
  (x.kind = 'authenticity' AND b.kind IN ['business', 'research']) OR (x.kind = 'design' AND b.kind IN ['authenticity', 'business']))
MERGE (x)-[:BASED_ON]->(b)`;

// What an agent searching the graph sees besides the node: the run it came from, its project, and what it was based on.
const SEARCH = `
MATCH (n:Decision|Artifact|Conversation {teamId: $teamId})
WHERE coalesce(n.runId, '') <> $runId AND (NOT n:Conversation OR n.useful = true)
  AND (toLower(coalesce(n.title, '')) CONTAINS toLower($q) OR toLower(coalesce(n.summary, '')) CONTAINS toLower($q))
OPTIONAL MATCH (n)<-[:PRODUCED|DECIDED]-(r:Run)
OPTIONAL MATCH (n)-[:IN_PROJECT]->(p:Project)
RETURN CASE WHEN n:Decision THEN 'decision' WHEN n:Conversation THEN 'chat' ELSE 'artifact' END AS kind, coalesce(n.title, '') AS title, coalesce(n.summary, '') AS summary,
       head(collect(DISTINCT r.title)) AS run, head(collect(DISTINCT coalesce(p.name, p.title))) AS project,
       [(n)-[:BASED_ON]->(b) | b.title][..3] AS basedOn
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

  /** The project's own node, so runs, documents and decisions hang off one place. */
  syncProject(teamId: string, p: { id: string; name: string; repoUrl: string }): Promise<boolean> {
    return this.safe(`Project ${p.id}`, () => this.graph.write(teamId, UPSERT_PROJECT, { id: p.id, name: p.name.slice(0, 120), repoUrl: p.repoUrl.slice(0, 300) }));
  }

  syncRun(teamId: string, r: GraphRunInfo): Promise<boolean> {
    const title = r.request.slice(0, 120);
    return this.safe(`Run ${r.id}`, async () => {
      await this.graph.write(teamId, UPSERT_RUN, { id: r.id, projectId: r.projectId, request: r.request, title, summary: `${r.status} · ${r.branch}`, status: r.status, branch: r.branch });
      await this.graph.write(teamId, LINK_PREVIOUS_RUN, { id: r.id, projectId: r.projectId });
    });
  }

  /** The run read these: the project's uploads and approved documents. */
  linkUsedDocuments(teamId: string, run: { id: string; projectId: string }): Promise<boolean> {
    return this.safe(`Documents used by ${run.id}`, () => this.graph.write(teamId, LINK_USED_DOCS, { runId: run.id, projectId: run.projectId }));
  }

  /** The run approved this document (its node id: see docNodeId). */
  linkRunDocument(teamId: string, runId: string, docId: string): Promise<boolean> {
    return this.safe(`Document ${docId} of ${runId}`, () => this.graph.write(teamId, LINK_RUN_DOC, { runId, docId }));
  }

  /** Connects nodes written before the graph had relationships. Safe to run any time: it only adds what is missing. */
  async relink(teamId: string): Promise<void> {
    await this.safe('Relinking the graph', async () => {
      await this.graph.write(teamId, RELINK, {});
      await this.graph.write(teamId, RELINK_RUN_ORDER, {});
      await this.graph.write(teamId, RELINK_BASIS, {});
    });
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
