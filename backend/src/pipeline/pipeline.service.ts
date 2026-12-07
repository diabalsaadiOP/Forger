import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNotNull } from 'drizzle-orm';
import { ModelRegistry } from '../ai/model-registry.js';
import { DEFAULT_MODEL_ID } from '../ai/connected-models.js';
import { PROJECT_LOOKUP, SETTINGS_READER, type ProjectLookup, type RoleSetup, type RunRole, type SettingsReader } from '../contracts/services.js';
import type { Database } from '../database/database.js';
import { runs } from '../runs/runs.schema.js';
import type { RunArtifacts, RunPlan, RunResult } from '../runs/runs.types.js';
import { buildLayers, buildTask, layersToView, planToText } from './agent-factory.js';
import { runArchitect, runDev, runPersonaCheck, runQa, runReview, type AgentCtx } from './agents.js';
import { RunGraph } from './run-graph.js';
import { countDiff, formatDuration, formatTokens, honestQaHeadline, honestText, MAX_SEND_BACKS, safePath, type DevOutput, type PlanOutput } from './schemas.js';
import { stageArchitectDone, stageDevRunning, stagesDone, stagesFailed, stageQaRunning, stageReviewRunning } from './stages.js';

type RunRow = typeof runs.$inferSelect;
const STAGE_OF: Record<RunRole, string> = {
  architect: 'Architect',
  dev: 'Dev',
  qa: 'QA',
  review: 'Review',
};
const RESTART_NOTICE = 'The server restarted while this run was in progress.';

/** Thrown inside a worker when the run was cancelled or changed under it: stop quietly. */
class Stop extends Error {}

const failureNotice = (role: RunRole) => `The ${STAGE_OF[role]} agent could not finish (the model did not respond or gave an unusable answer). Try again.`;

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

  constructor(
    @InjectDrizzle() private readonly db: Database,
    @Inject(SETTINGS_READER) private readonly settings: SettingsReader,
    @Inject(PROJECT_LOOKUP) private readonly projects: ProjectLookup,
    private readonly models: ModelRegistry,
    private readonly graph: RunGraph,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Tests build the real AppModule against live databases: never rewrite runs there.
    if (process.env.NODE_ENV === 'test') return;
    await this.recoverInterrupted().catch((e: unknown) => this.logger.warn(`Run recovery skipped: ${e instanceof Error ? e.message : String(e)}`));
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
    return n;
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
      });
    this.inflight.add(p);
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
    const persona = personas.find((p) => p.id === art?.personaId) ?? personas.find((p) => p.name === row.personaName);
    const setup: RoleSetup | undefined = setups.find((s) => s.role === role);
    const modelId = row.models?.[role] ?? setup?.defaultModelId ?? DEFAULT_MODEL_ID;
    const ctx: AgentCtx = { model: this.models.languageModel(modelId), signal };
    const label = (setup?.models.find((m) => m.id === modelId)?.label ?? modelId).split(' · ')[0]!;
    return {
      persona,
      pinnedSkills: setup?.pinnedSkills ?? [],
      ctx,
      modelLabel: label,
    };
  }

  /** The architect phase: plan, persona check, then wait at the gate. */
  private async planPhase(teamId: string, runId: string, signal: AbortSignal, feedback?: string): Promise<void> {
    const started = Date.now();
    let row = await this.load(teamId, runId);
    try {
      const { persona, pinnedSkills, ctx, modelLabel } = await this.context(row, 'architect', signal);
      const projectName = await this.projectName(row);
      const art = row.artifacts;
      const previous = art?.plan ? planToText(art.plan) : row.plan ? runPlanToText(row.plan) : undefined;
      const layers = buildLayers({
        role: 'architect',
        pinnedSkills,
        persona,
        task: buildTask('architect', {
          request: row.request,
          projectName,
          ...(previous && feedback ? { previous, feedback } : {}),
        }),
      });
      const found = await runArchitect(ctx, layers, (q) => this.graph.search(teamId, runId, q));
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

  /** Dev, QA and Review with at most MAX_SEND_BACKS send-backs to Dev. */
  private async buildPhase(teamId: string, runId: string, signal: AbortSignal, approvalNote?: string): Promise<void> {
    let row = await this.load(teamId, runId);
    let role: RunRole = 'dev';
    try {
      let art: RunArtifacts = row.artifacts ?? {
        workMs: 0,
        senders: [],
        graphSaved: [],
      };
      const plan = art.plan ?? (row.plan ? runPlanToPlan(row.plan) : undefined);
      if (!plan) throw new Error('run has no plan');
      const projectName = await this.projectName(row);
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
          row = await this.sendBack(row, signal, art, 'QA', qa.output.headline);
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
          row = await this.sendBack(row, signal, art, 'Review', review.output.headline);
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

  private async devStep(row: RunRow, signal: AbortSignal, task: string) {
    const { persona, pinnedSkills, ctx } = await this.context(row, 'dev', signal);
    const out = await runDev(ctx, buildLayers({ role: 'dev', pinnedSkills, persona, task }));
    const files = out.output.files.filter((f) => safePath(f.path));
    if (!files.length) throw new Error('dev produced no usable file paths');
    return { ...out, output: { ...out.output, files } };
  }

  private async qaStep(row: RunRow, signal: AbortSignal, task: string) {
    const { persona, pinnedSkills, ctx } = await this.context(row, 'qa', signal);
    return runQa(ctx, buildLayers({ role: 'qa', pinnedSkills, persona, task }));
  }

  private async reviewStep(row: RunRow, signal: AbortSignal, task: string) {
    const { persona, pinnedSkills, ctx } = await this.context(row, 'review', signal);
    return runReview(ctx, buildLayers({ role: 'review', pinnedSkills, persona, task }));
  }

  private sendBack(row: RunRow, signal: AbortSignal, art: RunArtifacts, from: 'QA' | 'Review', headline: string): Promise<RunRow> {
    const n = row.attempts + 1;
    const text = from === 'QA' ? honestQaHeadline('fail', headline) : honestText(headline, 'changes requested');
    return this.step(row, signal, {
      stage: 'Dev',
      stages: stageDevRunning(row.stages, n, art.senders),
      artifacts: art,
      notice: `${from} sent this back to Dev (attempt ${n}): ${text}`.slice(0, 400),
    });
  }

  private async giveUp(row: RunRow, art: RunArtifacts, label: 'QA' | 'Review', notice: string): Promise<void> {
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
        notes: [...review.notes.map((n) => honestText(n, 'See the proposed patch.')), 'Nothing was run: the patch is a proposal and no repository was changed.'],
      },
      graph: graphLines,
    };
    if (signal.aborted) throw new Stop();
    const done = await this.cas(row, {
      status: 'done',
      stage: 'Done',
      stages: stagesDone(row.stages, attempts, art.senders, reviewMeta),
      notice: null,
      result,
      artifacts: {
        ...art,
        graphSaved: [...saved, ...(plannedBefore ? ['plan'] : [])],
      },
    });
    if (done) await this.graph.syncRun(row.teamId, done);
  }

  /** A model or system error: the run fails with a safe notice (detail only in the server log). */
  private async fail(row: RunRow, role: RunRole, error: unknown, signal: AbortSignal): Promise<void> {
    if (error instanceof Stop || signal.aborted) return;
    this.logger.error(`Run ${row.id} failed in ${STAGE_OF[role]}: ${error instanceof Error ? error.message : String(error)}`);
    const failed = await this.cas(row, {
      status: 'failed',
      stage: 'Failed',
      stages: stagesFailed(row.stages, STAGE_OF[role]),
      notice: failureNotice(role),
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
