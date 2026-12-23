import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, sql } from 'drizzle-orm';
import { INTERVIEW_PERSONA, LOCAL_REPOS, type LocalRepos, PERSONA_WRITER, docNodeId, WEB_SEARCH, type WebSearch, type FoundationKind, PROJECT_DOCS, PROJECT_LOOKUP, PROJECT_PERSONA, PROJECT_VIEW, SETTINGS_READER, type PersonaWriter, type ProjectDocs, type ProjectPersonaSetter, type ProjectLookup, type ProjectRecord, type ProjectViewReader, type RoleSetup, type SettingsReader } from '../contracts/services.js';
import type { Database } from '../database/database.js';
import { DEFAULT_MODEL_ID, isConnectedModel } from '../ai/connected-models.js';
import { ModelRegistry } from '../ai/model-registry.js';
import { Neo4jService } from '../graph/neo4j.service.js';
import { personaFromAuthenticity } from '../pipeline/foundation-flow.js';
import { PipelineService } from '../pipeline/pipeline.service.js';
import { RunGraph } from '../pipeline/run-graph.js';
import { CurrentTeam } from '../session/current-team.js';
import { answerFoundation, approveFoundation, foundationGate, rejectFoundation } from './foundation-state.js';
import { approve, cancel, reject, resume, startStages, type ResumePhase, type RunTransition } from './run-state.js';
import { runCounters, runs } from './runs.schema.js';
import type { StartRun } from './runs.schemas.js';
import { RunActivity } from './run-activity.js';
import { MODEL_STAGES, type ModelStage, type RunDetail, type RunRole, type RunSummary } from './runs.types.js';

const GRAPH_TIMEOUT_MS = 3_000;
const RECENT_LIMIT = 20;

// shortcut: "similar" is the latest runs of other projects with their decision ref, no semantic ranking, upgrade with embeddings when graph search lands
const SIMILAR_RUNS = `
MATCH (r:Run {teamId: $teamId}) WHERE r.projectId <> $projectId
OPTIONAL MATCH (r)--(d:Decision {teamId: $teamId})
RETURN r.projectId AS projectId, r.request AS title, head(collect(coalesce(d.ref, d.id))) AS ref
ORDER BY max(r.updatedAt) DESC LIMIT 3`;

type RunRow = typeof runs.$inferSelect;

@Injectable()
export class RunsService {
  private readonly logger = new Logger(RunsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    @Inject(PROJECT_LOOKUP) private readonly projects: ProjectLookup,
    @Inject(PROJECT_VIEW) private readonly view: ProjectViewReader,
    @Inject(SETTINGS_READER) private readonly settings: SettingsReader,
    private readonly graph: Neo4jService,
    private readonly current: CurrentTeam,
    private readonly models: ModelRegistry,
    private readonly pipeline: PipelineService,
    private readonly activity: RunActivity,
    private readonly runGraph: RunGraph,
    @Inject(PROJECT_DOCS) private readonly docs: ProjectDocs,
    @Inject(PERSONA_WRITER) private readonly personaWriter: PersonaWriter,
    @Inject(PROJECT_PERSONA) private readonly projectPersona: ProjectPersonaSetter,
    @Inject(WEB_SEARCH) private readonly search: WebSearch,
    @Inject(LOCAL_REPOS) private readonly localRepos: LocalRepos,
  ) {}

  private get teamId() {
    return this.current.teamId;
  }

  async listRecent(): Promise<RunSummary[]> {
    const [rows, projects] = await Promise.all([this.db.select().from(runs).where(eq(runs.teamId, this.teamId)).orderBy(desc(runs.startedAt)).limit(RECENT_LIMIT), this.projects.list(this.teamId)]);
    const names = new Map(projects.map((p) => [p.id, p.name]));
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      projectName: names.get(r.projectId) ?? r.projectId,
      request: r.request,
      // the summary type has no "cancelled"; a cancelled run is reported as failed
      status: r.status === 'cancelled' ? 'failed' : r.status,
      stage: r.stage,
      branch: r.branch,
      startedAt: r.startedAt.toISOString(),
    }));
  }

  async get(id: string): Promise<RunDetail> {
    return this.detail(await this.row(id));
  }

  /** The stored real diff of a sandbox run, as data. 404 when the run (of this team) has none. */
  async patch(id: string): Promise<string> {
    const text = (await this.row(id)).artifacts?.patchText;
    if (!text) throw new NotFoundException('This run has no patch.');
    return text;
  }

  async runSetup(projectId: string) {
    const project = await this.requireProject(projectId);
    const view = await this.view.get(this.teamId, projectId);
    if (!view) throw new NotFoundException('Project not found.');
    const [personas, roles, tools, last, similarRuns, docs] = await Promise.all([
      this.settings.personas(this.teamId, projectId),
      this.settings.roleSetups(this.teamId, projectId),
      this.settings.runTools(this.teamId, projectId),
      this.db.select({ last: runCounters.last }).from(runCounters).where(eq(runCounters.teamId, this.teamId)),
      this.similarRuns(projectId),
      this.docs.list(this.teamId, projectId),
    ]);
    return {
      project: view,
      repo: this.localRepos.pathOf(project.repoUrl) ?? project.repoUrl.replace(/^github\.com\//, ''),
      baseBranch: 'main', // shortcut: always main, read the repo default branch when the GitHub integration lands
      // a preview, not a reservation: another start may take this number first
      nextBranch: `forger/run-${(last[0]?.last ?? 0) + 1}`,
      // the project's own persona first, so it is the default
      personas: [...personas].sort((a, b) => Number(b.id === project.personaId) - Number(a.id === project.personaId)),
      roles: this.connectedRoles(roles),
      tools,
      similarRuns,
      // what the Business, Authenticity and Design workflow already has for this project (the form shows what a run will do)
      foundation: { documents: docs.filter((d) => d.kind !== 'upload').map((d) => ({ kind: d.kind, version: d.version })), research: { available: this.search.available() } },
    };
  }

  async start(projectId: string, input: StartRun): Promise<{ runId: string }> {
    const project = await this.requireProject(projectId);
    const [personas, roles] = await Promise.all([this.settings.personas(this.teamId, projectId), this.settings.roleSetups(this.teamId, projectId)]);
    // the chosen persona, else the project's own; a project may have none yet (agents then run without persona rules)
    const interviewPersona = input.personaId === INTERVIEW_PERSONA;
    if (!interviewPersona && input.personaId && !personas.some((p) => p.id === input.personaId)) throw new BadRequestException(`Unknown persona "${input.personaId}" for this project.`);
    const persona = interviewPersona ? undefined : personas.find((p) => p.id === (input.personaId ?? project.personaId));
    for (const setup of roles) {
      const chosen = input.models[setup.role];
      if (!setup.models.some((m) => m.id === chosen)) throw new BadRequestException(`Unknown model "${chosen}" for the ${setup.role} role.`);
      this.models.assertConnected(chosen); // 400 before anything is created
    }

    // One atomic statement allocates the number: concurrent starts serialize on the counter row.
    const [counter] = await this.db
      .insert(runCounters)
      .values({ teamId: this.teamId, last: 1 })
      .onConflictDoUpdate({
        target: runCounters.teamId,
        set: { last: sql`${runCounters.last} + 1` },
      })
      .returning({ last: runCounters.last });
    const id = `run-${counter!.last}`;
    const [row] = await this.db
      .insert(runs)
      .values({
        teamId: this.teamId,
        id,
        projectId: project.id,
        request: input.request,
        status: 'running',
        stage: 'Architect',
        branch: `forger/${id}`,
        personaName: interviewPersona ? 'Interview-based' : (persona?.name ?? 'No persona yet'),
        startedBy: this.current.user.name,
        startedAt: new Date(),
        stages: startStages(),
        models: input.models,
        artifacts: {
          ...(persona ? { personaId: persona.id } : {}),
          ...(interviewPersona ? { interviewPersona: true } : {}),
          workMs: 0,
          senders: [],
          graphSaved: [],
        },
      })
      .returning();
    await this.runGraph.syncProject(this.teamId, { id: project.id, name: project.name, repoUrl: project.repoUrl });
    await this.syncGraph(row!);
    this.pipeline.launchPlan(this.teamId, id); // the Architect runs in the background
    return { runId: id };
  }

  async approve(id: string, note: string | undefined) {
    const gate = foundationGate(await this.row(id));
    if (gate === 'review') return this.approveDocument(id);
    if (gate === 'answers') throw new ConflictException('Answer the questions first: this run is waiting for your answers, not for an approval.');
    const detail = await this.transition(id, (r) => approve(r, note, this.current.user.name));
    this.pipeline.launchBuild(this.teamId, id, note);
    return detail;
  }

  async reject(id: string, reason: string) {
    const gate = foundationGate(await this.row(id));
    if (gate === 'review') {
      const detail = await this.transition(id, (r) => rejectFoundation(r, reason));
      this.pipeline.launchPlan(this.teamId, id); // the same agent writes the document again with the reason
      return detail;
    }
    if (gate === 'answers') throw new ConflictException('Answer the questions first: this run is waiting for your answers.');
    const detail = await this.transition(id, (r) => reject(r, reason));
    this.pipeline.launchPlan(this.teamId, id, reason);
    return detail;
  }

  /** A failed or cancelled run continues where it stopped (see `resume` in run-state.ts); it does not start a new run. */
  async resume(id: string) {
    const launch = { phase: 'gate' as ResumePhase }; // set inside the transition: a plain variable would be narrowed away
    const detail = await this.transition(id, (r) => {
      const t = resume(r);
      launch.phase = t.phase;
      return { status: t.status, stage: t.stage, stages: t.stages, notice: t.notice, ...(t.artifacts ? { artifacts: t.artifacts } : {}), ...(t.attempts !== undefined ? { attempts: t.attempts } : {}) };
    });
    if (launch.phase === 'plan') this.pipeline.launchPlan(this.teamId, id);
    else if (launch.phase === 'build') this.pipeline.launchBuild(this.teamId, id);
    return detail;
  }

  /** The founder answers the interview questions (any may be "I don't know"); the workflow goes on. */
  async answer(id: string, answers: { id: string; text: string }[], done: boolean) {
    const detail = await this.transition(id, (r) => answerFoundation(r, answers, done));
    this.pipeline.launchPlan(this.teamId, id);
    return detail;
  }

  /** Approves the document at the gate: it becomes the project's current version of that document, then the workflow goes on. */
  private async approveDocument(id: string) {
    let approved: { kind: FoundationKind; title: string; content: string; screens?: { name: string; html: string }[] | undefined } | undefined;
    const detail = await this.transition(id, (r) => {
      const t = approveFoundation(r, this.current.user.name);
      approved = t.approved;
      return { status: t.status, stage: t.stage, stages: t.stages, notice: t.notice, artifacts: t.artifacts };
    });
    const row = await this.row(id);
    // shortcut: the approval and the stored document are two writes, not one transaction; an error here is logged and the next run sees the old document
    if (approved) await this.docs.saveFoundation(this.teamId, row.projectId, approved.kind, approved.title, approved.content, approved.screens).then((doc) => this.runGraph.linkRunDocument(this.teamId, id, docNodeId(row.projectId, doc.id))).catch((e: unknown) => this.logger.error(`Approved ${approved!.kind} document of ${id} not stored: ${e instanceof Error ? e.message : String(e)}`));
    if (approved?.kind === 'authenticity') await this.deriveProjectPersona(row.projectId, approved.content);
    this.pipeline.launchPlan(this.teamId, id);
    return detail;
  }

  /** The approved Authenticity document becomes the project's persona and its default: the voice and rules every later agent follows. */
  private async deriveProjectPersona(projectId: string, authenticity: string) {
    try {
      const project = await this.requireProject(projectId);
      const persona = personaFromAuthenticity(project.name, authenticity);
      if (!persona) return;
      const id = `${projectId}-persona-from-authenticity`;
      await this.personaWriter.upsertProjectPersona(this.teamId, projectId, { ...persona, id });
      await this.projectPersona.setPersona(this.teamId, projectId, id);
    } catch (error) {
      this.logger.error(`Persona of ${projectId} not derived from its authenticity document: ${error instanceof Error ? error.message : String(error)}`); // never fails the approval
    }
  }

  /**
   * Chooses the model of one stage of this run. It applies the next time that stage runs (a stage that is working keeps its model until it
   * finishes); a finished run cannot be changed. 400 for a model that is not connected, 409 for a finished run.
   */
  async setStageModel(id: string, stage: ModelStage, modelId: string) {
    this.models.assertConnected(modelId);
    return this.transition(id, (r) => {
      if (r.status === 'done') throw new ConflictException('This run is finished: its stages cannot use another model.');
      return { artifacts: { ...r.artifacts, stageModels: { ...r.artifacts?.stageModels, [stage]: modelId } } } as RunTransition;
    });
  }

  async cancel(id: string) {
    const detail = await this.transition(id, cancel);
    this.pipeline.abort(this.teamId, id); // stops the in-flight model call; the worker's compare-and-set cannot overwrite `cancelled`
    return detail;
  }

  /** The pickers list only models that can run; the default is a connected one. */
  private connectedRoles(roles: RoleSetup[]): RoleSetup[] {
    return roles.map((r) => {
      const models = this.models.connectedOnly(r.models);
      return {
        ...r,
        models,
        defaultModelId:
          isConnectedModel(r.defaultModelId) && models.some((m) => m.id === r.defaultModelId)
            ? r.defaultModelId
            : models.some((m) => m.id === DEFAULT_MODEL_ID)
              ? DEFAULT_MODEL_ID
              : (models[0]?.id ?? DEFAULT_MODEL_ID),
      };
    });
  }

  /** Applies a state-machine transition; the update is conditional on the status read, so racing changes cannot both win. */
  private async transition(id: string, apply: (r: RunRow) => RunTransition): Promise<RunDetail> {
    const current = await this.row(id);
    const next = apply(current);
    const [updated] = await this.db
      .update(runs)
      .set(next)
      .where(and(eq(runs.teamId, this.teamId), eq(runs.id, id), eq(runs.status, current.status)))
      .returning();
    if (!updated) {
      // someone else changed it first: 409 with the new status
      throw new ConflictException(`This run is ${(await this.row(id)).status} and can no longer be changed.`);
    }
    await this.syncGraph(updated);
    return this.detail(updated);
  }

  private async row(id: string): Promise<RunRow> {
    const [row] = await this.db
      .select()
      .from(runs)
      .where(and(eq(runs.teamId, this.teamId), eq(runs.id, id)));
    if (!row) throw new NotFoundException('Run not found.');
    return row;
  }

  private async requireProject(id: string): Promise<ProjectRecord> {
    const project = await this.projects.findById(this.teamId, id);
    if (!project) throw new NotFoundException('Project not found.');
    return project;
  }

  private async detail(r: RunRow): Promise<RunDetail> {
    const project = await this.projects.findById(this.teamId, r.projectId);
    const detail: RunDetail = {
      id: r.id,
      projectId: r.projectId,
      projectName: project?.name ?? r.projectId,
      repoUrl: project?.repoUrl ?? '',
      request: r.request,
      status: r.status,
      stage: r.stage,
      branch: r.branch,
      personaName: r.personaName,
      startedAt: r.startedAt.toISOString(),
      startedBy: r.startedBy,
      stages: r.stages,
      branchPushed: r.artifacts?.branchPushed === true, // set by the pipeline only after a real push
    };
    if (r.artifacts?.mode) detail.mode = r.artifacts.mode;
    // the model each stage uses now: its own choice, else the run's model for the role (the document stages share the Architect's)
    detail.stageModels = Object.fromEntries(MODEL_STAGES.map((st) => [st, r.artifacts?.stageModels?.[st] ?? r.models?.[st in (r.models ?? {}) ? (st as RunRole) : 'architect'] ?? DEFAULT_MODEL_ID]));
    if (r.notice) detail.notice = r.notice;
    if (r.status === 'running') {
      const activity = this.activity.list(r.id);
      if (activity.length) detail.activity = activity;
    }
    if (r.artifacts?.foundation) detail.foundation = r.artifacts.foundation;
    if (r.plan) detail.plan = r.plan;
    if (r.result) detail.result = { ...r.result, patchAvailable: Boolean(r.artifacts?.patchText) };
    return detail;
  }

  private syncGraph(r: RunRow): Promise<boolean> {
    return this.runGraph.syncRun(this.teamId, r);
  }

  private async similarRuns(projectId: string): Promise<{ project: string; title: string; ref?: string }[]> {
    try {
      const [rows, projects] = await Promise.all([
        withTimeout(
          this.graph.read<{
            projectId: string;
            title: string;
            ref: string | null;
          }>(this.teamId, SIMILAR_RUNS, { projectId }),
        ),
        this.projects.list(this.teamId),
      ]);
      const names = new Map(projects.map((p) => [p.id, p.name]));
      return rows.map((r) => ({
        project: names.get(r.projectId) ?? r.projectId,
        title: r.title,
        ...(r.ref ? { ref: r.ref } : {}),
      }));
    } catch (error) {
      this.logger.warn(`Similar runs unavailable: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }
}

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('graph timed out')), GRAPH_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
