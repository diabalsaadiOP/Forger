import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import { docNodeId, type DocKind, type FoundationKind, type ProjectDocRecord, type ProjectDocs } from '../contracts/services.js';
import type { Database } from '../database/database.js';
import { Neo4jService } from '../graph/neo4j.service.js';
import { MAX_DOC_CHARS, cleanName, extractText } from './extract-text.js';
import { projectDocs } from './foundation.schema.js';

export const MAX_UPLOADS_PER_PROJECT = 30;
const GRAPH_TIMEOUT_MS = 3_000;

// Fixed Cypher, values as parameters. Documents are Artifact nodes with no run, so the chat and the Architect's graph search find them.
const UPSERT_DOC = `
MERGE (x:Artifact {id: $id, teamId: $teamId})
SET x.projectId = $projectId, x.runId = '', x.title = $title, x.summary = $summary, x.kind = $kind, x.updatedAt = timestamp()
WITH x
MERGE (p:Project {id: $projectId, teamId: $teamId})
ON CREATE SET p.projectId = $projectId, p.kind = 'project', p.title = $projectId
MERGE (x)-[:IN_PROJECT]->(p)`;
// A document is BASED_ON the documents it was written from (what the next agent should read first when it questions this one).
const BASIS: Record<string, string[]> = { research: ['upload'], business: ['research', 'upload'], authenticity: ['business', 'research'], design: ['authenticity', 'business'] };
const LINK_BASIS = `
MATCH (x:Artifact {id: $id, teamId: $teamId})
MATCH (b:Artifact {teamId: $teamId, projectId: $projectId}) WHERE b.id <> x.id AND b.kind IN $basis
MERGE (x)-[:BASED_ON]->(b)`;
const DELETE_DOC = `MATCH (a:Artifact {id: $id, teamId: $teamId}) DETACH DELETE a`;

const toRecord = (r: typeof projectDocs.$inferSelect): ProjectDocRecord => ({
  id: r.id,
  kind: r.kind as DocKind,
  title: r.title,
  content: r.content,
  status: r.kind === 'upload' ? 'none' : 'approved',
  version: r.version,
  ...(r.screens?.length ? { screens: r.screens } : {}),
  updatedAt: r.updatedAt,
});
/** A first-lines summary for graph search: the model cites the title, the summary says what it holds. */
const summaryOf = (content: string) => content.replace(/\s+/g, ' ').slice(0, 600);

@Injectable()
export class FoundationService implements ProjectDocs {
  private readonly logger = new Logger(FoundationService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly graph: Neo4jService,
  ) {}

  async list(teamId: string, projectId: string): Promise<ProjectDocRecord[]> {
    const rows = await this.db
      .select()
      .from(projectDocs)
      .where(and(eq(projectDocs.teamId, teamId), eq(projectDocs.projectId, projectId)))
      .orderBy(asc(projectDocs.id));
    return rows.map(toRecord);
  }

  async get(teamId: string, projectId: string, id: number): Promise<ProjectDocRecord> {
    const [row] = await this.db.select().from(projectDocs).where(and(eq(projectDocs.teamId, teamId), eq(projectDocs.projectId, projectId), eq(projectDocs.id, id)));
    if (!row) throw new NotFoundException('Document not found.');
    return toRecord(row);
  }

  /** An uploaded file: its text is extracted (untrusted data), stored, and added to the knowledge graph (best effort). */
  async upload(teamId: string, projectId: string, rawName: string, bytes: Uint8Array): Promise<ProjectDocRecord> {
    const name = cleanName(rawName);
    if (!name) throw new BadRequestException('The file needs a name.');
    return this.store(teamId, projectId, name, await extractText(name, bytes));
  }

  /** A note written by Forger (for example findings saved from a chat): stored like an upload, with the same limits. */
  async addNote(teamId: string, projectId: string, title: string, content: string): Promise<ProjectDocRecord> {
    const name = cleanName(title) || 'Note';
    return this.store(teamId, projectId, name, content.replace(/\0/g, '').trim().slice(0, MAX_DOC_CHARS));
  }

  private async store(teamId: string, projectId: string, name: string, content: string): Promise<ProjectDocRecord> {
    if (!content) throw new BadRequestException('The note is empty.');
    const [{ n }] = await this.db
      .select({ n: count() })
      .from(projectDocs)
      .where(and(eq(projectDocs.teamId, teamId), eq(projectDocs.projectId, projectId), eq(projectDocs.kind, 'upload')));
    if (n >= MAX_UPLOADS_PER_PROJECT) throw new BadRequestException(`A project can hold ${MAX_UPLOADS_PER_PROJECT} uploaded documents. Remove one first.`);
    const [row] = await this.db.insert(projectDocs).values({ teamId, projectId, kind: 'upload', title: name, content }).returning();
    const record = toRecord(row!);
    await this.syncGraph(teamId, projectId, record);
    return record;
  }

  /** Uploads can be removed; the foundation documents are replaced by a new approval, never deleted by hand. */
  async removeUpload(teamId: string, projectId: string, id: number): Promise<void> {
    const [row] = await this.db
      .delete(projectDocs)
      .where(and(eq(projectDocs.teamId, teamId), eq(projectDocs.projectId, projectId), eq(projectDocs.id, id), eq(projectDocs.kind, 'upload')))
      .returning({ id: projectDocs.id });
    if (!row) {
      const exists = await this.db.select({ id: projectDocs.id }).from(projectDocs).where(and(eq(projectDocs.teamId, teamId), eq(projectDocs.projectId, projectId), eq(projectDocs.id, id)));
      throw exists.length ? new BadRequestException('Only uploaded documents can be removed. A foundation document is replaced when a run approves a new version.') : new NotFoundException('Document not found.');
    }
    await this.graphWrite(`document ${id}`, () => this.graph.write(teamId, DELETE_DOC, { id: this.nodeId(projectId, id) }));
  }

  async saveFoundation(teamId: string, projectId: string, kind: FoundationKind, title: string, content: string, screens?: { name: string; html: string }[]): Promise<ProjectDocRecord> {
    const [row] = await this.db
      .insert(projectDocs)
      .values({ teamId, projectId, kind, title: title.slice(0, 120), content, screens: screens ?? null })
      .onConflictDoUpdate({
        target: [projectDocs.teamId, projectDocs.projectId, projectDocs.kind],
        targetWhere: sql`${projectDocs.kind} <> 'upload'`,
        set: { title: title.slice(0, 120), content, screens: screens ?? null, version: sql`${projectDocs.version} + 1`, updatedAt: new Date() },
      })
      .returning();
    const record = toRecord(row!);
    await this.syncGraph(teamId, projectId, record);
    return record;
  }

  private nodeId = docNodeId;

  private syncGraph(teamId: string, projectId: string, d: ProjectDocRecord): Promise<void> {
    const id = this.nodeId(projectId, d.id);
    return this.graphWrite(`document ${d.id}`, async () => {
      await this.graph.write(teamId, UPSERT_DOC, { id, projectId, title: d.title.slice(0, 200), summary: summaryOf(d.content), kind: d.kind });
      const basis = BASIS[d.kind];
      if (basis) await this.graph.write(teamId, LINK_BASIS, { id, projectId, basis });
    });
  }

  /** Best effort and bounded: the knowledge graph being down never fails an upload or an approval. */
  private async graphWrite(what: string, work: () => Promise<unknown>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([work(), new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('graph timed out')), GRAPH_TIMEOUT_MS)))]);
    } catch (error) {
      this.logger.warn(`${what} not saved to the graph: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
