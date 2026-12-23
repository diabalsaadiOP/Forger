import { Inject, Injectable, Logger, Optional, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNotNull } from 'drizzle-orm';
import { ModelRegistry } from '../ai/model-registry.js';
import { DEFAULT_RETRY_POLICY, PROVIDER_RETRY, ProviderUnavailableError, withProviderRetry, type RetryPolicy } from '../ai/provider-retry.js';
import { APICallError, RetryError } from 'ai';
import { DEFAULT_MODEL_ID, isConnectedModel, providerOf, type ConnectedModelId } from '../ai/connected-models.js';
import { PROJECT_DOCS, PROJECT_LOOKUP, REPO_CREDENTIALS, SETTINGS_READER, USAGE_RECORDER, WEB_SEARCH, LOCAL_REPOS, SKILL_GUIDANCE, type SkillGuidance, type LocalRepos, type FoundationKind, type ProjectDocs, type ProjectLookup, type WebSearch, type RepoCredentials, type RoleSetup, type RunRole, type SettingsReader, type UsageRecorder } from '../contracts/services.js';
import type { Database } from '../database/database.js';
import { projects as projectsTable } from '../projects/projects.schema.js';
import { runs } from '../runs/runs.schema.js';
import type { FoundationState, ModelStage, RunArtifacts, RunPlan, RunResult } from '../runs/runs.types.js';
import { CONFIDENT, runResearch, runBusiness, runDesign, runInterview, runAuthenticity, runMockups, runTriage, type FoundationInput, type Triage } from './foundation-agents.js';
import { INTERVIEW_LABEL, KIND_LABEL, MAX_FOLLOW_UPS, MAX_INTERVIEW_ROUNDS, chooseKinds, foundationStages, foundationText, markStage, nextStep, stageText } from './foundation-flow.js';
import { type DesignTokens } from './design-kit.js';
import { type Mockup } from './mockup-html.js';
import { buildLayers, buildTask, layersToView, planToText } from './agent-factory.js';
import { graphSearchTool, runArchitect, runDev, runPersonaCheck, runQa, runReview, type AgentCtx } from './agents.js';
import { RunActivity } from '../runs/run-activity.js';
import { HostGit } from '../sandbox/host-git.js';
import type { ToolEvent } from '../sandbox/sandbox-tools.js';
import { DIFF_MAX_BYTES, type SandboxSession } from '../sandbox/sandbox-session.js';
import { SandboxService } from '../sandbox/sandbox.service.js';
import { SandboxBusyError, SandboxError } from '../sandbox/sandbox.types.js';
import { RunGraph } from './run-graph.js';
import { publishBranch, type PublishOutcome } from './publish.js';
import { issuesToFeedback } from './standards-check.js';
import { runStandardsGate } from './standards-gate.js';
import { standardsFor } from './standards.js';
import { readTools, runSandboxDev, runSandboxQa, runSandboxReview, type ReadTools } from './sandbox-agents.js';
import { countDiff, formatDuration, formatTokens, honestQaHeadline, honestText, MAX_SEND_BACKS, safePath, type DevOutput, type PlanOutput } from './schemas.js';
import { stageArchitectDone, stageDevRunning, stageMeta, stagesDone, stagesFailed, stageQaRunning, stageReviewRunning } from './stages.js';

type RunRow = typeof runs.$inferSelect;
const STAGE_OF: Record<RunRole, string> = {
  architect: 'Architect',
  dev: 'Dev',
  qa: 'QA',
  review: 'Review',
};
const RESTART_NOTICE = 'The server restarted while this run was in progress. Resume it to continue where it stopped.';

/** Thrown inside a worker when the run was cancelled or changed under it: stop quietly. */
class Stop extends Error {}

/** How long a planning sandbox may wait for a free slot before the Architect plans from the graph only. */
const PLAN_SANDBOX_WAIT_MS = 15_000;
/** The part of the real diff placed in a prompt; the full diff stays reachable through the read tools. */
const PROMPT_DIFF_BYTES = 24_000;

/** One close() call per session, whichever of the abort and the finally block gets there first. */
function closeOnce(session: SandboxSession, signal: AbortSignal): () => Promise<void> {
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= session.close().catch(() => undefined));
  if (signal.aborted) void close();
  else signal.addEventListener('abort', () => void close(), { once: true });
  return close;
}

/** A fixed vocabulary for the notice: raw sandbox or git messages never reach the run. */
function fallbackReason(e: unknown): string {
  if (e instanceof SandboxBusyError) return 'all sandboxes are busy';
  const m = e instanceof SandboxError ? e.message : '';
  if (/^Repository (URL|host) /.test(m) && !/resolved/.test(m)) return 'the repository URL is not usable';
  if (/^git \w+ failed|could not be resolved/.test(m)) return 'the repository could not be cloned';
  return 'the sandbox could not start';
}

const boundedDiff = (diff: string) => (diff.length > PROMPT_DIFF_BYTES ? `${diff.slice(0, PROMPT_DIFF_BYTES)}\n[diff shortened here: read the files for the rest]` : diff);
const githubBranchUrl = (repoUrl: string, branch: string): string | undefined => {
  const m = /^(?:https:\/\/)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(repoUrl);
  return m ? `https://github.com/${m[1]}/${m[2]}/tree/${branch}` : undefined;
};
const FOUNDATION_WORD = { pass: 'Pass', drift: 'Drift', profile_change: 'Profile change needed' } as const;
/** Review's check against the approved business, authenticity and design documents, as one note. */
const foundationNotes = (r: { foundationCheck?: { verdict: keyof typeof FOUNDATION_WORD; note: string } | undefined }): string[] => (r.foundationCheck ? [`Foundation: ${FOUNDATION_WORD[r.foundationCheck.verdict]}. ${r.foundationCheck.note}`] : []);
/** A model must not claim a push: only the pipeline pushes, after review. */
const noPushClaim = (text: string) => (/\bpush(ed|ing)?\b/i.test(text) ? 'See the diff.' : text);

type BuildSandbox = { session: SandboxSession; close: () => Promise<void>; token: string | null; repoUrl: string; local: boolean };

// A local project's folder is cloned and published to with a git that accepts local paths. The path comes from LocalRepos (built from a
// validated slug), never from a request; every other project keeps the https-only git.
const localGit = new HostGit({ allowLocalRepos: true });

/** One short wait at most (and none when the provider asks for more): see drawScreens. */
const SCREEN_RETRY: RetryPolicy = { scheduleMs: [4_000], maxTotalWaitMs: 15_000 };
/** The model that draws the design screens (see screenCtx). */
const SCREEN_MODEL = 'gemini-3-flash-preview';

const failureNotice = (label: string) => `The ${label} agent could not finish (the model did not respond or gave an unusable answer). Try again.`;

/** Everything but Gemini takes the tool loop and the structured answer as two requests (see generateWithTools). */
const splitsStructured = (modelId: string) => isConnectedModel(modelId) && providerOf(modelId) !== 'google';

/** What the model did with its tools, for a failure notice: "It called read_file x2, list_files x1." */
const describeCalls = (calls: string[]): string => {
  const n = new Map<string, number>();
  for (const c of calls) n.set(c, (n.get(c) ?? 0) + 1);
  return calls.length ? `It called ${[...n].map(([k, v]) => `${k} x${v}`).join(', ')}.` : 'It called no tools.';
};

const PROVIDER_NAME = { google: 'Gemini', groq: 'Groq', cloudflare: 'Cloudflare', trinity: 'The self-hosted server' } as const;
/** A key the provider refuses (401), a plan that is missing (402) or a model the key may not use (403): waiting cannot help, another model or key can. */
const refusedNotice = (label: string, modelId: string) =>
  `The ${label} agent could not run: ${PROVIDER_NAME[providerOf(modelId as ConnectedModelId)]} did not accept the key for ${modelId} (a missing subscription or no access to this model). Choose another model for this stage, then resume the run.`;
const isRefused = (error: unknown) => {
  const e = RetryError.isInstance(error) && error.lastError ? error.lastError : error;
  return APICallError.isInstance(e) && [401, 402, 403].includes(e.statusCode ?? 0);
};

const unavailableNotice = (label: string, e: ProviderUnavailableError) =>
  e.kind === 'quota'
    ? `The ${label} agent could not run: the Gemini quota for this key is used up or not available for this model. Check the plan and billing in Google AI Studio, then try again.`
    : `Gemini stayed overloaded for about ${Math.max(1, Math.round(e.waitedMs / 60_000))} min, so the ${label} agent was stopped. Try again in a few minutes.`;

/**
 * Runs the agents for a run in the background. Every status change is a compare-and-set on `status = 'running'`,
 * so a cancelled run (or a run changed by anything else) is never overwritten by the worker.
 * shortcut: one in-process worker per run on a single instance, replaced by a durable job queue in M5.
 */
@Injectable()
export class PipelineService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PipelineService.name);
  private readonly active = new Map<string, AbortController>();
  private readonly inflight = new Set<Promise<unknown>>();
  /** The workers of each run (a relaunch can overlap the one it aborted), so a caller can wait for exactly these. */
  private readonly workers = new Map<string, Set<Promise<unknown>>>();

  constructor(
    @InjectDrizzle() private readonly db: Database,
    @Inject(SETTINGS_READER) private readonly settings: SettingsReader,
    @Inject(PROJECT_LOOKUP) private readonly projects: ProjectLookup,
    private readonly models: ModelRegistry,
    private readonly graph: RunGraph,
    private readonly sandbox: SandboxService,
    private readonly git: HostGit,
    @Inject(REPO_CREDENTIALS) private readonly credentials: RepoCredentials,
    @Inject(USAGE_RECORDER) private readonly usage: UsageRecorder,
    @Inject(PROJECT_DOCS) private readonly docs: ProjectDocs,
    @Inject(WEB_SEARCH) private readonly search: WebSearch,
    @Inject(LOCAL_REPOS) private readonly localRepos: LocalRepos,
    @Optional() private readonly activity?: RunActivity,
    @Optional() @Inject(SKILL_GUIDANCE) private readonly skills?: SkillGuidance,
    @Optional() @Inject(PROVIDER_RETRY) private readonly retryPolicy: RetryPolicy = DEFAULT_RETRY_POLICY,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Tests build the real AppModule against live databases: never rewrite runs there.
    if (process.env.NODE_ENV === 'test') return;
    await this.recoverInterrupted().catch((e: unknown) => this.logger.warn(`Run recovery skipped: ${e instanceof Error ? e.message : String(e)}`));
    // nodes written before the graph had relationships are connected once, in the background (idempotent: it only adds what is missing)
    void this.relinkGraph();
  }

  /**
   * Runs left `running` by a previous process have no worker: mark them failed.
   * Only runs the pipeline started are recovered: they store their chosen `models`. Seeded demo runs have none and are left alone.
   */
  async recoverInterrupted(): Promise<number> {
    const stuck = await this.db.select().from(runs).where(and(eq(runs.status, 'running'), isNotNull(runs.models)));
    let n = 0;
    for (const r of stuck) {
      if (this.active.has(this.key(r.teamId, r.id))) continue;
      const label = r.stages.find((s) => s.state === 'current')?.label ?? r.stage;
      const [done] = await this.db
        .update(runs)
        .set({
          status: 'failed',
          stage: 'Failed',
          stages: stagesFailed(r.stages, label),
          notice: RESTART_NOTICE,
        })
        .where(and(eq(runs.teamId, r.teamId), eq(runs.id, r.id), eq(runs.status, 'running')))
        .returning();
      if (done) {
        n++;
        await this.graph.syncRun(done.teamId, done);
      }
    }
    // containers of dead owners (label-matched by the sandbox service; live ones are never touched)
    await this.sandbox.sweepOrphans().catch((e: unknown) => this.logger.warn(`Sandbox sweep skipped: ${e instanceof Error ? e.message : String(e)}`));
    return n;
  }

  private async relinkGraph(): Promise<void> {
    const [a, b] = await Promise.all([this.db.selectDistinct({ teamId: runs.teamId }).from(runs).catch(() => []), this.db.selectDistinct({ teamId: projectsTable.teamId }).from(projectsTable).catch(() => [])]);
    for (const teamId of new Set([...a, ...b].map((r) => r.teamId))) await this.graph.relink(teamId);
  }

  async onModuleDestroy(): Promise<void> {
    for (const ac of this.active.values()) ac.abort();
    await this.whenIdle();
  }

  /** Resolves when no worker is running (used by shutdown and tests). */
  async whenIdle(): Promise<void> {
    while (this.inflight.size) await Promise.allSettled(this.inflight);
  }

  /** Aborts the in-flight model call of a cancelled run. */
  abort(teamId: string, runId: string): void {
    this.active.get(this.key(teamId, runId))?.abort();
  }

  /**
   * Aborts these runs and waits until their workers are gone: the model call is cancelled, the sandbox closed and any
   * best-effort graph write finished, so nothing of these runs is written afterwards. The caller marks them cancelled first
   * (the workers' compare-and-set then cannot change them).
   */
  async abortRuns(teamId: string, runIds: string[]): Promise<void> {
    const keys = runIds.map((id) => this.key(teamId, id));
    for (const key of keys) this.active.get(key)?.abort();
    await Promise.allSettled(keys.flatMap((key) => [...(this.workers.get(key) ?? [])]));
  }

  /** Starts the Architect (first plan, or a revision with the reject reason). */
  launchPlan(teamId: string, runId: string, feedback?: string): void {
    this.launch(teamId, runId, (signal) => this.planPhase(teamId, runId, signal, feedback));
  }

  /** Starts Dev, QA and Review after the gate was approved. */
  launchBuild(teamId: string, runId: string, approvalNote?: string): void {
    this.launch(teamId, runId, (signal) => this.buildPhase(teamId, runId, signal, approvalNote));
  }

  private key = (teamId: string, runId: string) => `${teamId}:${runId}`;

  private launch(teamId: string, runId: string, work: (signal: AbortSignal) => Promise<void>): void {
    const key = this.key(teamId, runId);
    const ac = new AbortController();
    this.active.get(key)?.abort();
    this.active.set(key, ac);
    const p = work(ac.signal)
      .catch((e: unknown) => {
        if (!(e instanceof Stop)) this.logger.error(`Run ${runId} worker crashed: ${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => {
        if (this.active.get(key) === ac) this.active.delete(key);
        this.inflight.delete(p);
        const mine = this.workers.get(key);
        mine?.delete(p);
        if (mine?.size === 0) this.workers.delete(key);
      });
    this.inflight.add(p);
    this.workers.set(key, (this.workers.get(key) ?? new Set()).add(p));
  }

  /** Compare-and-set on status: null when the run is no longer `running` (cancelled or changed). */
  private async cas(r: { teamId: string; id: string }, set: Partial<typeof runs.$inferInsert>): Promise<RunRow | null> {
    const [row] = await this.db
      .update(runs)
      .set(set)
      .where(and(eq(runs.teamId, r.teamId), eq(runs.id, r.id), eq(runs.status, 'running')))
      .returning();
    return row ?? null;
  }

  private async step(r: { teamId: string; id: string }, signal: AbortSignal, set: Partial<typeof runs.$inferInsert>): Promise<RunRow> {
    if (signal.aborted) throw new Stop();
    const row = await this.cas(r, set);
    if (!row) throw new Stop();
    return row;
  }

  private async projectName(row: RunRow): Promise<string> {
    return (await this.projects.findById(row.teamId, row.projectId))?.name ?? row.projectId;
  }

  private async load(teamId: string, runId: string): Promise<RunRow> {
    const [row] = await this.db
      .select()
      .from(runs)
      .where(and(eq(runs.teamId, teamId), eq(runs.id, runId)));
    if (!row || row.status !== 'running') throw new Stop();
    return row;
  }

  private async context(row: RunRow, role: RunRole, signal: AbortSignal) {
    const [personas, setups] = await Promise.all([this.settings.personas(row.teamId, row.projectId), this.settings.roleSetups(row.teamId, row.projectId)]);
    const art = row.artifacts;
    // a run started with no persona follows the project's persona as it is now (the first run creates it from the Authenticity document)
    const projectPersonaId = art?.personaId ? undefined : (await this.projects.findById(row.teamId, row.projectId))?.personaId;
    const persona = personas.find((p) => p.id === art?.personaId) ?? personas.find((p) => p.name === row.personaName) ?? personas.find((p) => p.id === projectPersonaId);
    const setup: RoleSetup | undefined = setups.find((s) => s.role === role);
    const modelId = row.artifacts?.stageModels?.[role] ?? row.models?.[role] ?? setup?.defaultModelId ?? DEFAULT_MODEL_ID;
    const ctx: AgentCtx = {
      model: this.models.languageModel(modelId),
      signal,
      splitStructured: splitsStructured(modelId),
      onUsage: (u) => this.usage.record({ teamId: row.teamId, projectId: row.projectId, runId: row.id, source: role, model: modelId, ...u }),
      // Dev's writes and commands show on the run page as they happen
      ...(role === 'dev' && this.activity ? { onTool: (e: ToolEvent) => this.activity?.record(row.id, e.tool === 'write_file' ? { text: `Wrote ${e.path} (${e.lines} lines)`, ...(e.path ? { path: e.path } : {}), ...(e.lines !== undefined ? { lines: e.lines } : {}) } : { text: `Ran ${e.command}` }) } : {}),
    };
    const label = (setup?.models.find((m) => m.id === modelId)?.label ?? modelId).split(' · ')[0]!;
    // the approved business, authenticity and design documents go to every agent as one delimited block
    const foundation = foundationText((await this.docs.list(row.teamId, row.projectId).catch(() => [])).filter((d) => d.kind !== 'upload'));
    return {
      persona,
      pinnedSkills: setup?.pinnedSkills ?? [],
      ctx,
      modelLabel: label,
      foundation,
    };
  }

  /**
   * The Business, Authenticity and Design workflow that runs before the Architect (see foundation-flow.ts). Resumable: each call does the
   * next piece of work from the run's stored state, then either finishes (returns the row: the Architect goes on) or parks the run at a
   * founder gate (returns null: answers to the interview, or a document to approve). The founder's action (runs/foundation-state.ts)
   * clears the gate and launches the planner again, which lands here.
   * shortcut: every agent here opens its own short read-only clone of the repository; share one session per phase if clone time matters.
   */
  private async foundationPhase(start: RunRow, signal: AbortSignal): Promise<RunRow | null> {
    let row = start;
    const art0 = row.artifacts;
    if (!art0 || (!art0.foundation && art0.plan)) return row; // a seeded run, or one from before this workflow existed
    // each document stage uses the model chosen for it on the run page, else the run's Architect model (read again at every stage: the choice can change at a gate)
    const ctxFor = (stage: ModelStage | 'triage'): AgentCtx => {
      const modelId = row.artifacts?.stageModels?.[stage === 'triage' ? 'business' : stage] ?? row.models?.architect ?? DEFAULT_MODEL_ID;
      return {
        model: this.models.languageModel(modelId),
        signal,
        splitStructured: splitsStructured(modelId),
        onUsage: (u) => this.usage.record({ teamId: row.teamId, projectId: row.projectId, runId: row.id, source: 'foundation', model: modelId, ...u }),
      };
    };
    const projectName = await this.projectName(row);
    let label: string = KIND_LABEL.business;
    try {
      const started = Date.now();
      const all = await this.docs.list(row.teamId, row.projectId);
      const uploads = all.filter((d) => d.kind === 'upload').map((d) => ({ title: d.title, content: d.content }));
      const approvedDocs = (): FoundationInput['approved'] => Object.fromEntries(all.filter((d) => d.kind !== 'upload').map((d) => [d.kind, d.content]));
      let state: FoundationState | undefined = art0.foundation;
      let workMs = art0.workMs;
      const save = async (next: FoundationState, set: Partial<typeof runs.$inferInsert>) => {
        state = next;
        row = await this.step(row, signal, { ...set, artifacts: { ...(row.artifacts ?? art0), foundation: next, workMs } });
        await this.graph.syncRun(row.teamId, row);
      };

      if (!state) {
        await this.graph.linkUsedDocuments(row.teamId, row); // the run reads the project's uploads and approved documents: link them in the graph
        const have = new Set(all.filter((d) => d.kind !== 'upload').map((d) => d.kind as FoundationKind));
        const firstRun = have.size === 0;
        let triage: Triage | null = null;
        const interviewPersona = art0.interviewPersona === true;
        if (!firstRun && !interviewPersona) {
          label = 'Triage';
          try {
            const heads = all.filter((d) => d.kind !== 'upload').map((d) => ({ kind: d.kind as FoundationKind, head: d.content.slice(0, 1500) }));
            triage = await this.withRetry(row, signal, () => runTriage(ctxFor('triage'), { projectName, request: row.request, docs: heads }));
          } catch (error) {
            if (signal.aborted) throw error;
            this.logger.warn(`Foundation triage failed for ${row.id}, no foundation changes: ${error instanceof Error ? error.message : String(error)}`); // a failed triage never blocks a run
          }
        }
        const { kinds, interview } = chooseKinds(have, triage, interviewPersona, this.search.available());
        const reason = interviewPersona && !firstRun
          ? 'You chose the interview-based persona: Forger interviews you and rewrites the Authenticity document and the persona from your answers.'
          : firstRun
          ? 'First run of this project: the interview, business, authenticity and design are written and approved first.'
          : kinds.length
            ? `${triage ? `${triage.complexity} change: ${triage.reason}` : 'Some documents are missing.'} Refreshing: ${kinds.map((k) => KIND_LABEL[k]).join(', ')}.`
            : triage
              ? `${triage.complexity} change: ${triage.reason} The approved documents still apply.`
              : 'The approved documents still apply.';
        const reasonFull = interview && !this.search.available() ? `${reason} Web research is off: no search key is configured.` : reason;
        const first = (interview ? 'interview' : (kinds[0] ?? 'done')) as FoundationState['step'];
        const next: FoundationState = { kinds, interview, reason: reasonFull, step: first, rounds: 0, qa: [], approved: [] };
        const stages = kinds.length || interview ? [...foundationStages(kinds, interview), ...row.stages.map((s) => (s.label === 'Architect' ? { label: s.label, state: 'pending' as const } : s))] : row.stages;
        await save(next, { stages, stage: first === 'done' ? row.stage : stageText(first), notice: null });
      }

      while (state && state.step !== 'done') {
        if (signal.aborted) throw new Stop();
        const step = state.step;
        label = step === 'interview' ? INTERVIEW_LABEL : KIND_LABEL[step];
        const repo = await this.openPlanSandbox(row, signal);
        try {
          const input: FoundationInput = {
            projectName,
            request: row.request,
            uploads,
            approved: approvedDocs(),
            qa: state.qa,
            ...(state.draft && state.feedback ? { previous: state.draft.content, feedback: state.feedback } : {}),
            ...(repo ? { repoTools: repo.tools as never } : {}),
          };
          const park = (next: FoundationState, gate: 'answers' | 'review') => {
            workMs += Date.now() - started;
            return save({ ...next, gate }, { status: 'waiting', stage: stageText(next.step, gate), stages: markStage(row.stages, label, { state: 'gate', note: { text: 'You', tone: 'warn' } }), notice: null });
          };

          if (step === 'interview') {
            // each round the agent reads all the answers so far and reports how well it understands; it stops at CONFIDENT or when the founder chooses to continue
            const round = await this.withRetry(row, signal, () => runInterview(ctxFor('interview'), input));
            const rounds = state.rounds + 1;
            if (round.confidence >= CONFIDENT || !round.questions.length || rounds >= MAX_INTERVIEW_ROUNDS) {
              const after = nextStep(state.kinds, state.approved);
              const meta = `${round.confidence}% sure`;
              await save({ ...state, rounds, step: after, confidence: round.confidence, understood: round.understood }, { stage: after === 'done' ? 'Architect' : stageText(after), stages: markStage(markStage(row.stages, INTERVIEW_LABEL, { state: 'done', meta }), after === 'done' ? 'Architect' : KIND_LABEL[after], { state: 'current', meta: 'running' }) });
              continue;
            }
            await park({ ...state, rounds, questions: round.questions, confidence: round.confidence, understood: round.understood }, 'answers');
            return null;
          }

          let draft: { title: string; content: string; gate?: import('../runs/runs.types.js').AuthGate; screens?: import('../runs/runs.types.js').Mockup[]; screensFailed?: boolean; skills?: string[] };
          if (step === 'research') {
            if (!this.search.available()) {
              // the key was removed while the run waited: skip the step, visibly
              const approved = [...state.approved, 'research' as const];
              const after = nextStep(state.kinds, approved);
              await save({ ...state, approved, step: after }, { stage: after === 'done' ? 'Architect' : stageText(after), stages: markStage(markStage(row.stages, KIND_LABEL.research, { state: 'done', meta: 'skipped: no web search' }), after === 'done' ? 'Architect' : KIND_LABEL[after], { state: 'current', meta: 'running' }) });
              continue;
            }
            const found = await this.withRetry(row, signal, () => runResearch(ctxFor('research'), input, this.search));
            draft = { title: found.title, content: found.content };
          } else if (step === 'business') draft = await this.withRetry(row, signal, () => runBusiness(ctxFor('business'), input));
          else if (step === 'design') {
            // the design skills the team enabled (Skills tab) guide the document and the screens: bounded guidance, best effort
            const [forDoc, forScreens] = await Promise.all([this.skills?.designGuidance(row.teamId, row.projectId, false), this.skills?.designGuidance(row.teamId, row.projectId, true)]);
            const doc = await this.withRetry(row, signal, () => runDesign(ctxFor('design'), { ...input, ...(forDoc?.text ? { skills: forDoc.text } : {}) }, this.search.available() ? this.search : undefined));
            draft = { title: doc.title, content: doc.content, ...(forDoc?.names.length ? { skills: forDoc.names } : {}) };
            // the document is drawn as screens the founder can look at; a drawing that fails never blocks the review, sending the draft back tries again
            try {
              const screens = await this.drawScreens(row, signal, ctxFor('design'), { ...input, designDoc: doc.content, ...(forScreens?.text ? { skills: forScreens.text } : {}) }, doc.tokens);
              if (screens.length) draft.screens = screens;
              else draft.screensFailed = true;
            } catch (error) {
              if (signal.aborted || error instanceof ProviderUnavailableError) throw error;
              this.logger.warn(`Screens of ${row.id} could not be drawn: ${error instanceof Error ? error.message : String(error)}`);
              draft.screensFailed = true;
            }
          }
          else {
            const auth = await this.withRetry(row, signal, () => runAuthenticity(ctxFor('authenticity'), input));
            // the pass rules are computed in code; a draft that does not pass gets one round of follow-up questions about its weakest dimensions
            if (!auth.gate.passed && (state.followUps ?? 0) < MAX_FOLLOW_UPS && !state.feedback && auth.followUps.length) {
              await park({ ...state, followUps: (state.followUps ?? 0) + 1, questions: auth.followUps }, 'answers');
              return null;
            }
            draft = auth;
          }
          const reviewed: FoundationState = { ...state, draft: { kind: step, ...draft } };
          delete reviewed.feedback;
          await park(reviewed, 'review');
          return null;
        } finally {
          await repo?.close();
        }
      }
      workMs += Date.now() - started;
      if (state) row = await this.step(row, signal, { artifacts: { ...(row.artifacts ?? art0), foundation: state, workMs } });
      return row;
    } catch (error) {
      await this.fail(row, 'architect', error, signal, label);
      return null;
    }
  }

  /** The architect phase: plan, persona check, then wait at the gate. */
  private async planPhase(teamId: string, runId: string, signal: AbortSignal, feedback?: string): Promise<void> {
    const started = Date.now();
    let row = await this.load(teamId, runId);
    const ready = await this.foundationPhase(row, signal); // null: waiting for the founder, or failed
    if (!ready) return;
    row = ready;
    try {
      const { persona, pinnedSkills, ctx, modelLabel, foundation } = await this.context(row, 'architect', signal);
      const projectName = await this.projectName(row);
      const art = row.artifacts;
      const previous = art?.plan ? planToText(art.plan) : row.plan ? runPlanToText(row.plan) : undefined;
      const repo = await this.openPlanSandbox(row, signal);
      const layers = buildLayers({
        role: 'architect',
        sandbox: Boolean(repo),
        pinnedSkills,
        persona,
        foundation,
        task: buildTask('architect', {
          request: row.request,
          projectName,
          ...(previous && feedback ? { previous, feedback } : {}),
        }),
      });
      let found: Awaited<ReturnType<typeof runArchitect>>;
      try {
        found = await this.withRetry(row, signal, () => runArchitect(ctx, layers, (q) => this.graph.search(teamId, runId, q), repo?.tools));
      } finally {
        await repo?.close(); // closed as soon as the plan is written: nothing waits at the approval gate holding a container
      }
      let personaCheck = 'persona check unavailable';
      let checkTokens = 0;
      try {
        const check = await runPersonaCheck(ctx, persona, planToText(found.plan));
        personaCheck = check.text;
        checkTokens = check.tokens;
      } catch (error) {
        if (signal.aborted) throw error;
        this.logger.warn(`Persona check failed for ${runId}: ${error instanceof Error ? error.message : String(error)}`);
      }
      const ms = Date.now() - started;
      const plan: RunPlan = {
        model: modelLabel,
        tokens: formatTokens(found.tokens + checkTokens),
        personaCheck,
        approach: found.plan.approach,
        changes: found.plan.changes,
        ...(found.plan.decision ? { decision: found.plan.decision } : {}),
        promptLayers: layersToView(layers),
        toolCalls: found.toolCalls,
        toolCallTotal: found.toolCallTotal,
      };
      // the plan and its decision go to the graph first (best effort, capped), so the run records what was saved
      if (signal.aborted) throw new Stop();
      const savedPlan = await this.graph.saveArtifact(teamId, row, 'plan', `Plan: ${row.request}`, found.plan.approach);
      await this.graph.saveDecision(teamId, row, found.plan.decision);
      const artifacts: RunArtifacts = {
        ...(art ?? { workMs: 0, senders: [], graphSaved: [] }),
        plan: found.plan,
        workMs: (art?.workMs ?? 0) + ms,
        graphSaved: savedPlan ? ['plan'] : [],
      };
      row = await this.step(row, signal, {
        status: 'waiting',
        stage: 'Approval gate',
        stages: stageArchitectDone(row.stages, formatDuration(ms)),
        notice: null,
        plan,
        artifacts,
      });
      await this.graph.syncRun(teamId, row);
    } catch (error) {
      await this.fail(row, 'architect', error, signal);
    }
  }

  /** A short-lived read-only session (no install, no network) so the plan is grounded in the real repo; undefined means plan from the graph only. */
  /**
   * Drawing screens is the hardest thing the foundation agents do, so it uses the strongest model that is connected (Gemini 3 Flash) whatever
   * the run's own models are; if that model is not available the run's Architect model draws them.
   */
  /**
   * Draws the screens with the strong model on a SHORT retry budget: that model's quota on a free key is tight, and a 5 minute wait per rate
   * limit would make the whole run crawl. If it is rate limited or unavailable, the run's own model draws them (with the normal patient retry).
   */
  private async drawScreens(row: RunRow, signal: AbortSignal, ctx: AgentCtx, input: FoundationInput, tokens: DesignTokens): Promise<Mockup[]> {
    const strong = this.screenCtx(row, signal, ctx);
    if (strong === ctx) return this.withRetry(row, signal, () => runMockups(ctx, input, tokens));
    try {
      return await this.withRetry(row, signal, () => runMockups(strong, input, tokens), SCREEN_RETRY);
    } catch (error) {
      if (!(error instanceof ProviderUnavailableError) || signal.aborted) throw error;
      this.logger.warn(`${SCREEN_MODEL} is rate limited or busy for ${row.id}; the screens are drawn by the run's own model instead`);
      return this.withRetry(row, signal, () => runMockups(ctx, input, tokens));
    }
  }

  private screenCtx(row: RunRow, signal: AbortSignal, fallback: AgentCtx): AgentCtx {
    try {
      const model = this.models.languageModel(SCREEN_MODEL);
      return { model, signal, onUsage: (u) => this.usage.record({ teamId: row.teamId, projectId: row.projectId, runId: row.id, source: 'foundation', model: SCREEN_MODEL, ...u }) };
    } catch {
      return fallback;
    }
  }

  /** Where a project's code is: its local folder (and the git that may read it), or its GitHub repository. */
  private repoTarget(repoUrl: string): { repoUrl: string; local: boolean; git?: HostGit } {
    const path = this.localRepos.pathOf(repoUrl);
    return path ? { repoUrl: path, local: true, git: localGit } : { repoUrl, local: false };
  }

  private async openPlanSandbox(row: RunRow, signal: AbortSignal): Promise<{ tools: ReadTools; close: () => Promise<void> } | undefined> {
    try {
      const project = await this.projects.findById(row.teamId, row.projectId);
      if (!project || (await this.sandbox.status()).status !== 'up') return undefined;
      const target = this.repoTarget(project.repoUrl);
      const token = target.local ? null : await this.credentials.getToken(row.teamId, row.projectId);
      const session = await this.sandbox.open({
        runId: row.id,
        teamId: row.teamId,
        projectId: row.projectId,
        repoUrl: target.repoUrl,
        ...(target.git ? { git: target.git } : {}),
        ...(token ? { token } : {}),
        signal: AbortSignal.any([signal, AbortSignal.timeout(PLAN_SANDBOX_WAIT_MS)]),
      });
      const close = closeOnce(session, signal);
      try {
        await session.prepare({ install: false });
      } catch {
        await close();
        return undefined;
      }
      return { tools: readTools(session, signal), close };
    } catch (error) {
      this.logger.log(`Planning ${row.id} without the repository: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  /**
   * Opens and prepares the build sandbox. `reason` (a fixed phrase) means the run must fall back to the text pipeline.
   * The returned session is already wired to close on abort; the caller closes it in a finally block.
   */
  private async openBuildSandbox(row: RunRow, signal: AbortSignal): Promise<BuildSandbox | { reason: string }> {
    const project = await this.projects.findById(row.teamId, row.projectId);
    if (!project) return { reason: 'the repository URL is not usable' };
    if ((await this.sandbox.status()).status !== 'up') return { reason: 'the sandbox runtime or image is not available' };
    const target = this.repoTarget(project.repoUrl);
    const token = target.local ? null : await this.credentials.getToken(row.teamId, row.projectId);
    let session: SandboxSession;
    try {
      session = await this.sandbox.open({
        runId: row.id,
        teamId: row.teamId,
        projectId: row.projectId,
        repoUrl: target.repoUrl,
        ...(target.git ? { git: target.git } : {}),
        ...(token ? { token } : {}),
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw new Stop();
      return { reason: fallbackReason(error) };
    }
    const close = closeOnce(session, signal);
    const opened: BuildSandbox = { session, close, token, repoUrl: target.repoUrl, local: target.local };
    let reported: Promise<unknown> = Promise.resolve();
    let said = false;
    const watch = setInterval(() => {
      if (said || session.phase !== 'installing') return;
      said = true;
      reported = this.cas(row, { notice: 'Installing dependencies', stages: stageMeta(row.stages, 'Dev', 'Installing dependencies') });
    }, 250);
    try {
      const prep = await session.prepare();
      if (prep.install && (prep.install.exitCode !== 0 || prep.install.timedOut)) {
        await close();
        return { reason: 'dependency install failed' };
      }
    } catch (error) {
      await close();
      if (signal.aborted) throw new Stop();
      this.logger.warn(`Sandbox for ${row.id} could not be prepared: ${error instanceof Error ? error.message : String(error)}`);
      return { reason: fallbackReason(error) };
    } finally {
      clearInterval(watch);
      await reported.catch(() => undefined);
    }
    if (signal.aborted) {
      await close();
      throw new Stop();
    }
    return opened;
  }

  /** Picks the mode, then runs the build: the real sandbox when it can be used, the text-only proposal otherwise. */
  private async buildPhase(teamId: string, runId: string, signal: AbortSignal, approvalNote?: string): Promise<void> {
    let row = await this.load(teamId, runId);
    try {
      let art: RunArtifacts = row.artifacts ?? { workMs: 0, senders: [], graphSaved: [] };
      const plan = art.plan ?? (row.plan ? runPlanToPlan(row.plan) : undefined);
      if (!plan) throw new Error('run has no plan');
      const projectName = await this.projectName(row);
      row = await this.step(row, signal, { notice: 'Preparing sandbox', stages: stageMeta(row.stages, 'Dev', 'Preparing sandbox') });
      const sb = await this.openBuildSandbox(row, signal);
      if ('reason' in sb) {
        const fallbackNotice = `Sandbox unavailable: ${sb.reason}. Ran as a text-only proposal.`;
        art = { ...art, mode: 'text', fallbackNotice };
        row = await this.step(row, signal, { notice: fallbackNotice, stages: stageMeta(row.stages, 'Dev', 'running'), artifacts: art });
        return await this.textBuild(row, art, plan, projectName, signal, approvalNote);
      }
      art = { ...art, mode: 'sandbox' };
      try {
        row = await this.step(row, signal, { artifacts: art });
        return await this.sandboxBuild(row, art, plan, projectName, signal, approvalNote, sb);
      } finally {
        await sb.close();
      }
    } catch (error) {
      await this.fail(row, 'dev', error, signal);
    }
  }

  /** The text-only pipeline (the fallback): Dev writes a proposal, QA desk-checks it, nothing runs. Its honesty rules are unchanged. */
  private async textBuild(row: RunRow, art: RunArtifacts, plan: PlanOutput, projectName: string, signal: AbortSignal, approvalNote?: string): Promise<void> {
    let role: RunRole = 'dev';
    try {
      let attempts = row.attempts;
      let feedback: string | undefined;
      let previous: string | undefined;
      for (;;) {
        attempts++;
        role = 'dev';
        let stages = stageDevRunning(row.stages, attempts, art.senders);
        row = await this.step(row, signal, { stage: 'Dev', stages, attempts });
        let t = Date.now();
        const dev = await this.devStep(
          row,
          signal,
          buildTask('dev', {
            request: row.request,
            projectName,
            plan,
            ...(approvalNote ? { approvalNote } : {}),
            ...(previous && feedback ? { previous, feedback } : {}),
          }),
        );
        const devMs = Date.now() - t;
        const patchText = patchToText(dev.output);
        art = { ...art, patch: dev.output, workMs: art.workMs + devMs };
        stages = stageQaRunning(stages, formatDuration(devMs));
        row = await this.step(row, signal, {
          stage: 'QA',
          stages,
          artifacts: art,
        });

        role = 'qa';
        t = Date.now();
        const qa = await this.qaStep(
          row,
          signal,
          buildTask('qa', {
            request: row.request,
            projectName,
            plan,
            patch: patchText,
          }),
        );
        const qaMs = Date.now() - t;
        art = { ...art, qa: qa.output, workMs: art.workMs + qaMs };
        if (qa.output.verdict === 'fail') {
          const feedbackText = `QA desk check failed: ${qa.output.headline}. ${qa.output.detail} Issues: ${qa.output.issues.join('; ') || 'none listed'}`.slice(0, 1500);
          if (attempts > MAX_SEND_BACKS) return await this.giveUp(row, art, 'QA', `QA still failing after ${MAX_SEND_BACKS} send-backs (${attempts} attempts): needs a human.`);
          art = { ...art, senders: [...art.senders, 'QA'] };
          row = await this.sendBack(row, signal, art, 'QA', honestQaHeadline('fail', qa.output.headline));
          feedback = feedbackText;
          previous = patchText;
          continue;
        }

        stages = stageReviewRunning(stages, formatDuration(qaMs));
        row = await this.step(row, signal, {
          stage: 'Review',
          stages,
          artifacts: art,
        });
        role = 'review';
        t = Date.now();
        const review = await this.reviewStep(
          row,
          signal,
          buildTask('review', {
            request: row.request,
            projectName,
            plan,
            patch: `${patchText}\n\nQA desk check: ${qa.output.headline}\n${qa.output.detail}`,
          }),
        );
        const reviewMs = Date.now() - t;
        art = { ...art, review: review.output, workMs: art.workMs + reviewMs };
        if (review.output.verdict === 'changes') {
          if (attempts > MAX_SEND_BACKS) return await this.giveUp(row, art, 'Review', `Review still asking for changes after ${MAX_SEND_BACKS} send-backs (${attempts} attempts): needs a human.`);
          art = { ...art, senders: [...art.senders, 'Review'] };
          row = await this.sendBack(row, signal, art, 'Review', honestText(review.output.headline, 'changes requested'));
          feedback = `Review asked for changes: ${review.output.headline}. ${review.output.notes.join('; ')}`.slice(0, 1500);
          previous = patchText;
          continue;
        }
        return await this.finish(row, signal, art, attempts, plan, formatDuration(reviewMs));
      }
    } catch (error) {
      await this.fail(row, role, error, signal);
    }
  }

  /** The real build: Dev, QA and Review work in one sandbox session; QA's verdict is checked against recorded commands; the branch is pushed. */
  private async sandboxBuild(row: RunRow, art: RunArtifacts, plan: PlanOutput, projectName: string, signal: AbortSignal, approvalNote: string | undefined, sb: BuildSandbox): Promise<void> {
    const { session } = sb;
    let role: RunRole = 'dev';
    try {
      let attempts = row.attempts;
      let feedback: string | undefined;
      let askedAgain = false;
      this.activity?.clear(row.id); // a resumed run starts with an empty feed
      const standards = standardsFor(`${row.request}\n${planToText(plan)}`).text || undefined; // the general rules plus the stack this work is in
      for (;;) {
        attempts++;
        role = 'dev';
        row = await this.step(row, signal, {
          stage: 'Dev',
          attempts,
          notice: 'Dev working',
          stages: stageMeta(stageDevRunning(row.stages, attempts, art.senders), 'Dev', 'Dev working'),
        });
        let t = Date.now();
        const dev = await this.devSandbox(row, signal, session, buildTask('dev', { request: row.request, projectName, plan, sandbox: true, ...(approvalNote ? { approvalNote } : {}), ...(feedback ? { feedback } : {}) }), standards);
        const devMs = Date.now() - t;
        const files = await session.numstat();
        if (!files.length) {
          // nothing changed: Dev gets one more try, then the run fails honestly
          if (askedAgain) return await this.giveUp(row, art, 'Dev', `Dev did not change any files after being asked twice: needs a human. ${describeCalls(dev.calls)}`);
          askedAgain = true;
          feedback = 'You made no changes to the workspace. Implement the plan now by writing files with write_file.';
          art = { ...art, workMs: art.workMs + devMs };
          row = await this.step(row, signal, { artifacts: art, notice: `Dev made no changes (attempt ${attempts}): asking again.` });
          continue;
        }
        // the real diff is the artifact (up to the 2 MB publish cap); a truncated one is stored as such and never pushed
        const diff = await session.diff({ maxBytes: DIFF_MAX_BYTES });
        art = { ...art, patchText: diff.diff, patchTruncated: diff.truncated, sandbox: { summary: dev.summary, files }, workMs: art.workMs + devMs };
        const shownDiff = boundedDiff(diff.diff);

        // the engineering standards, measured: a finding sends the work back to Dev with the reasons
        const breaches = await runStandardsGate(session, files, diff.diff, signal);
        if (breaches.length) {
          feedback = issuesToFeedback(breaches);
          if (attempts > MAX_SEND_BACKS) return await this.giveUp(row, art, 'Dev', `The code still breaks the engineering standards after ${MAX_SEND_BACKS} send-backs (${attempts} attempts): needs a human. ${breaches.slice(0, 3).map((b) => b.message.split('\n')[0]).join(' ')}`.slice(0, 600));
          art = { ...art, senders: [...art.senders, 'Standards'] };
          row = await this.sendBack(row, signal, art, 'Standards check', breaches[0]!.message.split('\n')[0]!);
          continue;
        }

        row = await this.step(row, signal, {
          stage: 'QA',
          stages: stageMeta(stageQaRunning(row.stages, formatDuration(devMs)), 'QA', 'QA running tests'),
          notice: 'QA running tests',
          artifacts: art,
        });
        role = 'qa';
        t = Date.now();
        const qa = await this.qaSandbox(row, signal, session, buildTask('qa', { request: row.request, projectName, plan, patch: shownDiff, sandbox: true }));
        const qaMs = Date.now() - t;
        const grounded = qa.grounded;
        art = { ...art, sandbox: { ...art.sandbox!, qa: grounded }, workMs: art.workMs + qaMs };
        if (grounded.verdict === 'fail') {
          feedback = `QA failed: ${grounded.headline}. ${grounded.issues.length ? `Issues: ${grounded.issues.join('; ')}. ` : ''}${grounded.detail}`.slice(0, 2500);
          if (attempts > MAX_SEND_BACKS) return await this.giveUp(row, art, 'QA', `QA still failing after ${MAX_SEND_BACKS} send-backs (${attempts} attempts): needs a human.`);
          art = { ...art, senders: [...art.senders, 'QA'] };
          row = await this.sendBack(row, signal, art, 'QA', grounded.headline);
          continue;
        }

        row = await this.step(row, signal, {
          stage: 'Review',
          stages: stageMeta(stageReviewRunning(row.stages, formatDuration(qaMs)), 'Review', 'Reviewing'),
          notice: 'Reviewing',
          artifacts: art,
        });
        role = 'review';
        t = Date.now();
        const review = await this.reviewSandbox(row, signal, session, buildTask('review', { request: row.request, projectName, plan, patch: shownDiff, qaReport: `${grounded.headline}\n${grounded.detail}`, sandbox: true }), standards);
        const reviewMs = Date.now() - t;
        art = { ...art, review: review.output, workMs: art.workMs + reviewMs };
        if (review.output.verdict === 'changes') {
          feedback = `Review asked for changes: ${review.output.headline}. ${review.output.notes.join('; ')}`.slice(0, 1500);
          if (attempts > MAX_SEND_BACKS) return await this.giveUp(row, art, 'Review', `Review still asking for changes after ${MAX_SEND_BACKS} send-backs (${attempts} attempts): needs a human.`);
          art = { ...art, senders: [...art.senders, 'Review'] };
          row = await this.sendBack(row, signal, art, 'Review', noPushClaim(review.output.headline));
          continue;
        }

        row = await this.step(row, signal, { stages: stageMeta(row.stages, 'Review', 'Publishing branch'), notice: 'Publishing branch', artifacts: art });
        const outcome = await publishBranch({
          git: sb.local ? localGit : this.git,
          repoUrl: sb.repoUrl,
          ...(sb.local ? { local: true } : {}),
          token: sb.token,
          branch: row.branch,
          ...(session.baseCommit ? { baseCommit: session.baseCommit } : {}),
          patch: diff.diff,
          truncated: diff.truncated,
          runId: row.id,
        });
        if (signal.aborted) throw new Stop();
        return await this.finishSandbox(row, signal, { ...art, branchPushed: outcome.pushed }, attempts, plan, formatDuration(reviewMs), outcome, sb.repoUrl);
      }
    } catch (error) {
      await this.fail(row, role, error, signal);
    }
  }

  private async devSandbox(row: RunRow, signal: AbortSignal, session: SandboxSession, task: string, standards?: string) {
    const { persona, pinnedSkills, ctx, foundation } = await this.context(row, 'dev', signal);
    return this.withRetry(row, signal, () => runSandboxDev(ctx, buildLayers({ role: 'dev', sandbox: true, pinnedSkills, persona, task, foundation, standards }), session));
  }

  private async qaSandbox(row: RunRow, signal: AbortSignal, session: SandboxSession, task: string) {
    const { persona, pinnedSkills, ctx, foundation } = await this.context(row, 'qa', signal);
    return this.withRetry(row, signal, () => runSandboxQa(ctx, buildLayers({ role: 'qa', sandbox: true, pinnedSkills, persona, task, foundation }), session));
  }

  private async reviewSandbox(row: RunRow, signal: AbortSignal, session: SandboxSession, task: string, standards?: string) {
    const { persona, pinnedSkills, ctx, foundation } = await this.context(row, 'review', signal);
    return this.withRetry(row, signal, () => runSandboxReview(ctx, buildLayers({ role: 'review', sandbox: true, pinnedSkills, persona, task, foundation, standards }), session, this.reviewMemory(row)));
  }

  private async finishSandbox(row: RunRow, signal: AbortSignal, art: RunArtifacts, attempts: number, plan: PlanOutput, reviewMeta: string, outcome: PublishOutcome, repoUrl: string): Promise<void> {
    const { sandbox, review } = art;
    const qa = sandbox?.qa;
    if (!sandbox || !qa || !review) throw new Error('missing stage output');
    const saved = art.graphSaved.filter((k) => k !== 'plan');
    const plannedBefore = art.graphSaved.includes('plan');
    const kinds: [Parameters<RunGraph['saveArtifact']>[2], string, string][] = [
      ['patch', `Patch: ${row.request}`, `${sandbox.summary} (${sandbox.files.length} file${sandbox.files.length === 1 ? '' : 's'} changed)`],
      ['test-report', `Test report: ${row.request}`, `${qa.headline}. ${qa.detail}`],
      ['review', `Review: ${row.request}`, `${review.headline}. ${review.notes.join(' ')}`],
    ];
    for (const [kind, title, summary] of kinds) if (await this.graph.saveArtifact(row.teamId, row, kind, title, summary)) saved.push(kind);
    const total = saved.length + (plannedBefore ? 1 : 0);
    const sendBacks = Math.max(0, attempts - 1);
    const graphLines = total
      ? [`Saved to the knowledge graph: ${total} artifact${total === 1 ? '' : 's'}`, ...(plan.decision ? [`Decision: ${plan.decision.title}`] : [])]
      : ['The knowledge graph was unavailable: nothing from this run was saved'];
    const branchUrl = outcome.pushed ? githubBranchUrl(repoUrl, row.branch) : undefined;
    const result: RunResult = {
      minutes: Math.max(1, Math.round(art.workMs / 60_000)),
      sendBacks,
      files: sandbox.files,
      qa: {
        headline: qa.headline,
        detail: `${qa.detail}${sendBacks ? ` Finished on attempt ${attempts} after ${sendBacks} send-back${sendBacks === 1 ? '' : 's'}.` : ''}`,
        commands: qa.commands,
      },
      review: {
        headline: `Reviewed · ${noPushClaim(review.headline)}`,
        notes: [...foundationNotes(review), ...review.notes.map(noPushClaim), outcome.pushed ? (outcome.local ? `Created ${row.branch} in the local project folder.` : `Pushed to ${row.branch}.`) : outcome.notice],
      },
      graph: graphLines,
      ...(branchUrl ? { branchUrl } : {}),
    };
    if (signal.aborted) throw new Stop();
    const done = await this.cas(row, {
      status: 'done',
      stage: 'Done',
      stages: stagesDone(row.stages, attempts, art.senders, reviewMeta),
      notice: outcome.notice,
      result,
      artifacts: { ...art, graphSaved: [...saved, ...(plannedBefore ? ['plan'] : [])] },
    });
    if (done) await this.graph.syncRun(row.teamId, done);
  }

  private async devStep(row: RunRow, signal: AbortSignal, task: string) {
    const { persona, pinnedSkills, ctx, foundation } = await this.context(row, 'dev', signal);
    const out = await this.withRetry(row, signal, () => runDev(ctx, buildLayers({ role: 'dev', pinnedSkills, persona, task, foundation })));
    const files = out.output.files.filter((f) => safePath(f.path));
    if (!files.length) throw new Error('dev produced no usable file paths');
    return { ...out, output: { ...out.output, files } };
  }

  private async qaStep(row: RunRow, signal: AbortSignal, task: string) {
    const { persona, pinnedSkills, ctx, foundation } = await this.context(row, 'qa', signal);
    return this.withRetry(row, signal, () => runQa(ctx, buildLayers({ role: 'qa', pinnedSkills, persona, task, foundation })));
  }

  private async reviewStep(row: RunRow, signal: AbortSignal, task: string) {
    const { persona, pinnedSkills, ctx, foundation } = await this.context(row, 'review', signal);
    return this.withRetry(row, signal, () => runReview(ctx, buildLayers({ role: 'review', pinnedSkills, persona, task, foundation }), this.reviewMemory(row)));
  }

  /** `text` is already honest for its mode (desk-check wording in text mode, the grounded headline in sandbox mode). */
  private sendBack(row: RunRow, signal: AbortSignal, art: RunArtifacts, from: 'QA' | 'Review' | 'Standards check', text: string): Promise<RunRow> {
    const n = row.attempts + 1;
    return this.step(row, signal, {
      stage: 'Dev',
      stages: stageDevRunning(row.stages, n, art.senders),
      artifacts: art,
      notice: `${from} sent this back to Dev (attempt ${n}): ${text}`.slice(0, 400),
    });
  }

  private async giveUp(row: RunRow, art: RunArtifacts, label: 'Dev' | 'QA' | 'Review', notice: string): Promise<void> {
    const failed = await this.cas(row, {
      status: 'failed',
      stage: 'Failed',
      stages: stagesFailed(row.stages, label),
      notice,
      artifacts: art,
    });
    if (failed) await this.graph.syncRun(row.teamId, failed);
  }

  private async finish(row: RunRow, signal: AbortSignal, art: RunArtifacts, attempts: number, plan: PlanOutput, reviewMeta: string): Promise<void> {
    const { patch, qa, review } = art;
    if (!patch || !qa || !review) throw new Error('missing stage output');
    // the graph first, so result.graph says what was really saved
    const saved = art.graphSaved.filter((k) => k !== 'plan');
    const plannedBefore = art.graphSaved.includes('plan');
    const kinds: [Parameters<RunGraph['saveArtifact']>[2], string, string][] = [
      ['patch', `Proposed patch: ${row.request}`, patch.summary],
      ['test-report', `Desk check: ${row.request}`, `${honestQaHeadline(qa.verdict, qa.headline)}. ${qa.detail}`],
      ['review', `Review: ${row.request}`, `${review.headline}. ${review.notes.join(' ')}`],
    ];
    for (const [kind, title, summary] of kinds) if (await this.graph.saveArtifact(row.teamId, row, kind, title, summary)) saved.push(kind);
    const total = saved.length + (plannedBefore ? 1 : 0);
    const sendBacks = Math.max(0, attempts - 1);
    const files = patch.files.map((f) => ({
      path: f.path,
      ...countDiff(f.diff),
    }));
    const graphLines = total
      ? [`Saved to the knowledge graph: ${total} artifact${total === 1 ? '' : 's'}`, ...(plan.decision ? [`Decision: ${plan.decision.title}`] : [])]
      : ['The knowledge graph was unavailable: nothing from this run was saved'];
    const result: RunResult = {
      minutes: Math.max(1, Math.round(art.workMs / 60_000)),
      sendBacks,
      files,
      qa: {
        headline: honestQaHeadline(qa.verdict, qa.headline),
        detail: `${honestText(qa.detail, 'A desk check of the proposed patch against the plan.')}${sendBacks ? ` Passed on attempt ${attempts} after ${sendBacks} send-back${sendBacks === 1 ? '' : 's'}.` : ''}`,
      },
      review: {
        headline: `Reviewed proposal · ${honestText(review.headline, 'approved')}`,
        notes: [...foundationNotes(review), ...review.notes.map((n) => honestText(n, 'See the proposed patch.')), 'Nothing was run: the patch is a proposal and no repository was changed.'],
      },
      graph: graphLines,
    };
    if (signal.aborted) throw new Stop();
    const done = await this.cas(row, {
      status: 'done',
      stage: 'Done',
      stages: stagesDone(row.stages, attempts, art.senders, reviewMeta),
      notice: art.fallbackNotice ?? null,
      result,
      artifacts: {
        ...art,
        graphSaved: [...saved, ...(plannedBefore ? ['plan'] : [])],
      },
    });
    if (done) await this.graph.syncRun(row.teamId, done);
  }

  /** Review's read-only memory: the same fixed graph search as the Architect's, scoped to this team and excluding this run. */
  private reviewMemory(row: RunRow) {
    return { graph_search: graphSearchTool((q) => this.graph.search(row.teamId, row.id, q)) };
  }

  /**
   * Runs one agent call and, when Gemini is overloaded, waits and runs it again (see ai/provider-retry.ts), showing the wait in the
   * run's notice. The call restarts from its beginning: a Dev call keeps the workspace, but its earlier tool steps are repeated.
   * shortcut: restarts the whole agent call instead of resuming mid-loop; upgrade if long Dev loops are often cut by overloads.
   */
  private withRetry<T>(row: RunRow, signal: AbortSignal, call: () => Promise<T>, policy: RetryPolicy = this.retryPolicy): Promise<T> {
    return withProviderRetry(call, policy, {
      signal,
      onWait: async ({ retry, waitMs }) => {
        const total = policy.scheduleMs.length;
        await this.cas(row, { notice: `Gemini is busy. Waiting ${Math.max(1, Math.round(waitMs / 1000))} s before trying again (retry ${retry} of ${total}).` });
      },
      onRecovered: async () => {
        await this.cas(row, { notice: row.notice ?? null });
      },
    });
  }

  /** The model a stage uses now: its own choice, else the run's model for its role (the document stages use the Architect's). */
  private stageModel(row: RunRow, label: string): string {
    const key = label.toLowerCase() as ModelStage;
    const role = (['dev', 'qa', 'review'].includes(key) ? key : 'architect') as RunRole;
    return row.artifacts?.stageModels?.[key] ?? row.models?.[role] ?? DEFAULT_MODEL_ID;
  }

  /** A model or system error: the run fails with a safe notice (detail only in the server log). */
  private async fail(row: RunRow, role: RunRole, error: unknown, signal: AbortSignal, label: string = STAGE_OF[role]): Promise<void> {
    if (error instanceof Stop || signal.aborted) return;
    this.logger.error(`Run ${row.id} failed in ${label}: ${error instanceof Error ? error.message : String(error)}`);
    const failed = await this.cas(row, {
      status: 'failed',
      stage: 'Failed',
      stages: stagesFailed(row.stages, label),
      notice: isRefused(error) ? refusedNotice(label, this.stageModel(row, label)) : error instanceof ProviderUnavailableError ? unavailableNotice(label, error) : failureNotice(label),
    });
    if (failed) await this.graph.syncRun(row.teamId, failed);
  }
}

const runPlanToPlan = (p: RunPlan): PlanOutput => ({
  approach: p.approach,
  changes: p.changes,
  ...(p.decision ? { decision: p.decision } : {}),
  rubric: [],
});
const runPlanToText = (p: RunPlan): string => planToText(runPlanToPlan(p));

/** The patch as text for QA and Review (delimited as data by the task builder). */
export const patchToText = (d: DevOutput): string => [`Summary: ${d.summary}`, ...d.files.map((f) => `--- ${f.kind} ${f.path}\n${f.diff}`)].join('\n\n');
