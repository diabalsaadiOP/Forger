import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray } from 'drizzle-orm';
import { INTERVIEW_PERSONA, LOCAL_REPOS, PROJECT_VIEW, SETTINGS_READER, type ProjectView, type ProjectViewReader, type SettingsReader } from '../contracts/services.js';
import type { Database } from '../database/database.js';
import { conversations } from '../chat/chat.schema.js';
import { Neo4jService } from '../graph/neo4j.service.js';
import { PipelineService } from '../pipeline/pipeline.service.js';
import { runs } from '../runs/runs.schema.js';
import { settingsItems } from '../settings/settings.schema.js';
import { projectDocs } from '../foundation/foundation.schema.js';
import { tokenUsage } from '../usage/usage.schema.js';
import { LocalReposService } from './local-repos.service.js';
import { projects } from './projects.schema.js';
import { RESERVED_SLUG, slugify, type CreateProject } from './projects.schemas.js';

// Fixed Cypher, values only as parameters. Every node the pipeline writes carries teamId and projectId.
const UPSERT_PROJECT_NODE = "MERGE (p:Project {id: $id, teamId: $teamId}) SET p.projectId = $id, p.kind = 'project', p.title = $name, p.name = $name, p.repoUrl = $repoUrl, p.updatedAt = timestamp()";
const DELETE_PROJECT_NODES = 'MATCH (n {teamId: $teamId, projectId: $projectId}) DETACH DELETE n';
const MAX_CANCEL_PASSES = 3;

/**
 * Creating and removing projects. Deleting is the one place that reaches across modules (runs, settings, chat, graph),
 * in this order: stop the work in flight, delete the Postgres rows in one transaction, then the graph nodes.
 */
@Injectable()
export class ProjectLifecycleService {

  private readonly log = new Logger(ProjectLifecycleService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    @Inject(PROJECT_VIEW) private readonly view: ProjectViewReader,
    @Inject(SETTINGS_READER) private readonly settings: SettingsReader,
    private readonly pipeline: PipelineService,
    private readonly graph: Neo4jService,
    @Inject(LOCAL_REPOS) private readonly localRepos: LocalReposService,
  ) {}

  /** The team's personas: the only ones a new project may use. */
  teamPersonas(teamId: string) {
    return this.settings.personas(teamId, ''); // no project has the id '': team rows only
  }

  async create(teamId: string, input: CreateProject): Promise<ProjectView> {
    const id = slugify(input.name);
    if (id === RESERVED_SLUG) throw new BadRequestException(`"${RESERVED_SLUG}" is reserved. Choose another project name.`);
    const personas = await this.teamPersonas(teamId);
    // no default persona: a project without one gets its own when its Authenticity document is approved ('' = none yet)
    const personaId = input.personaId === INTERVIEW_PERSONA ? '' : (input.personaId ?? ''); // interview-based: the first run writes it
    if (personaId && !personas.some((p) => p.id === personaId)) throw new BadRequestException('Choose one of the team personas, or none.');
    // the primary key (team, id) decides a race between two creates of the same slug
    const inserted = await this.db
      .insert(projects)
      .values({ teamId, id, name: input.name, repoUrl: input.repoUrl ?? `local:${id}`, personaId })
      .onConflictDoNothing()
      .returning({ id: projects.id });
    if (inserted.length === 0) throw new ConflictException(`A project named "${input.name}" already exists.`);
    if (!input.repoUrl) {
      // no GitHub repository: the project's code lives in a local git folder. If it cannot be made, the project is not created.
      try {
        await this.localRepos.create(id, input.name);
      } catch (error) {
        await this.db.delete(projects).where(and(eq(projects.teamId, teamId), eq(projects.id, id)));
        throw error;
      }
    }
    // the project's node in the knowledge graph, so everything about it hangs off one place (best effort: a graph outage never fails a create)
    await this.graph.write(teamId, UPSERT_PROJECT_NODE, { id, name: input.name.slice(0, 120), repoUrl: (input.repoUrl ?? `local:${id}`).slice(0, 300) }).catch((e: unknown) => this.log.warn(`Project ${id} not added to the graph: ${e instanceof Error ? e.message : String(e)}`));
    return (await this.view.get(teamId, id))!;
  }

  async remove(teamId: string, id: string): Promise<void> {
    const [exists] = await this.db.select({ id: projects.id }).from(projects).where(and(eq(projects.teamId, teamId), eq(projects.id, id)));
    if (!exists) throw new NotFoundException('Project not found.');

    await this.stopWork(teamId, id);

    await this.db.transaction(async (tx) => {
      // messages go with their conversation (foreign key, on delete cascade)
      await tx.delete(conversations).where(and(eq(conversations.teamId, teamId), eq(conversations.projectId, id)));
      await tx.delete(runs).where(and(eq(runs.teamId, teamId), eq(runs.projectId, id))); // run_counters stays: run ids stay unique
      await tx.delete(projectDocs).where(and(eq(projectDocs.teamId, teamId), eq(projectDocs.projectId, id)));
      await tx.delete(tokenUsage).where(and(eq(tokenUsage.teamId, teamId), eq(tokenUsage.projectId, id)));
      await tx.delete(settingsItems).where(and(eq(settingsItems.teamId, teamId), eq(settingsItems.projectId, id)));
      await tx.delete(projects).where(and(eq(projects.teamId, teamId), eq(projects.id, id))); // holds the encrypted repo token
    });

    try {
      await this.graph.write(teamId, DELETE_PROJECT_NODES, { projectId: id });
    } catch (error) {
      // shortcut: leftover nodes stay in Neo4j, tagged by teamId and projectId; remove them with DELETE_PROJECT_NODES (or a sweep for projectIds with no project row) when the graph is back.
      this.log.warn(`Project ${id} deleted, but its graph nodes could not be removed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Marks every running or waiting run cancelled, then aborts their workers and waits for them to finish. */
  private async stopWork(teamId: string, projectId: string): Promise<void> {
    // shortcut: a run started in the instant between the last pass and the transaction is not stopped; add a per-project lock when runs can start from several instances.
    for (let pass = 0; pass < MAX_CANCEL_PASSES; pass++) {
      const cancelled = await this.db
        .update(runs)
        .set({ status: 'cancelled', stage: 'Cancelled', notice: null })
        .where(and(eq(runs.teamId, teamId), eq(runs.projectId, projectId), inArray(runs.status, ['running', 'waiting'])))
        .returning({ id: runs.id });
      if (cancelled.length === 0) return;
      await this.pipeline.abortRuns(
        teamId,
        cancelled.map((r) => r.id),
      );
    }
  }
}
