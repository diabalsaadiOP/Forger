import { ConflictException } from '@nestjs/common';
import { INTERVIEW_LABEL, KIND_LABEL, markStage, stageText } from '../pipeline/foundation-flow.js';
import type { FoundationState, RunArtifacts, RunStage, RunStatus } from './runs.types.js';

export type RunTransition = {
  status: RunStatus;
  stage: string;
  stages: RunStage[];
  notice: string | null;
  /** Set by the foundation gates, which also change the run's stored state. */
  artifacts?: RunArtifacts;
  /** Set when resuming a build: Dev starts again from the approved plan. */
  attempts?: number;
};
type Current = { status: RunStatus; stages: RunStage[] };

const pending = (label: string): RunStage => ({ label, state: 'pending' });

/** Throws 409 unless the run is in one of the allowed statuses (ported from the frontend mock). */
export function assertStatus(status: RunStatus, allowed: RunStatus[]): void {
  if (!allowed.includes(status)) throw new ConflictException(`This run is ${status} and can no longer be changed.`);
}

// Approve and reject only move the state; the pipeline worker (src/pipeline) does the agent work after the transition.
export function approve(run: Current, note: string | undefined, approver: string): RunTransition {
  assertStatus(run.status, ['waiting']);
  return {
    status: 'running',
    stage: 'Dev',
    stages: run.stages.map((s): RunStage => {
      if (s.state === 'gate') return { label: s.label, state: 'done', meta: approver };
      if (s.label === 'Dev') return { ...s, state: 'current', meta: 'running' };
      return s;
    }),
    notice: note ? `Note passed to Dev: ${note}` : null,
  };
}

export function reject(run: Current, reason: string): RunTransition {
  assertStatus(run.status, ['waiting']);
  return {
    status: 'running',
    stage: 'Architect',
    stages: run.stages.map((s): RunStage => {
      if (s.label === 'Architect') return { label: s.label, state: 'current', meta: 'revising' };
      return s.state === 'gate' ? pending(s.label) : s;
    }),
    notice: `Sent back to Architect: ${reason}`,
  };
}

export function cancel(run: Current): RunTransition {
  assertStatus(run.status, ['waiting', 'running']);
  return {
    status: 'cancelled',
    stage: 'Cancelled',
    stages: run.stages.map((s) => (s.state === 'current' || s.state === 'gate' ? pending(s.label) : s)),
    notice: null,
  };
}

/** Stages of a freshly started run: the Architect is working, the gate comes after it. */
export function startStages(): RunStage[] {
  return [{ label: 'Architect', state: 'current', meta: 'running' }, pending('Approve plan'), pending('Dev'), pending('QA'), pending('Review')];
}

/** Stages of a run waiting at the plan approval gate (the Architect is done). */
export function waitingStages(architectMeta?: string): RunStage[] {
  return [
    {
      label: 'Architect',
      state: 'done',
      ...(architectMeta ? { meta: architectMeta } : {}),
    },
    {
      label: 'Approve plan',
      state: 'gate',
      note: { text: 'You', tone: 'warn' },
    },
    pending('Dev'),
    pending('QA'),
    pending('Review'),
  ];
}

export type ResumePhase = 'plan' | 'build' | 'gate';

const stepLabel = (step: FoundationState['step']) => (step === 'interview' ? INTERVIEW_LABEL : step === 'done' ? 'Architect' : KIND_LABEL[step]);

/**
 * A failed or cancelled run goes back to where it stopped, so the founder never has to start over:
 * - it was waiting at a gate (cancelled there): it waits at that gate again, with the same questions, draft or plan;
 * - it never got a plan (the workflow or the Architect stopped): that step runs again from the stored state;
 * - the plan was approved (Dev, QA or Review stopped): Dev starts again from the approved plan, in a fresh workspace.
 * `phase` says which worker to launch ('gate' needs none).
 */
export function resume(run: { status: RunStatus; stages: RunStage[]; artifacts: RunArtifacts | null }): RunTransition & { phase: ResumePhase } {
  assertStatus(run.status, ['failed', 'cancelled']);
  const art = run.artifacts;
  const fnd = art?.foundation;
  const failed = run.stages.find((s) => s.note?.text === 'failed')?.label;

  if (fnd?.gate && ((fnd.gate === 'answers' && fnd.questions?.length) || (fnd.gate === 'review' && fnd.draft))) {
    return {
      phase: 'gate',
      status: 'waiting',
      stage: stageText(fnd.step, fnd.gate),
      stages: markStage(run.stages, stepLabel(fnd.step), { state: 'gate', note: { text: 'You', tone: 'warn' } }),
      notice: null,
    };
  }

  const hasPlan = Boolean(art?.plan);
  if (!hasPlan) {
    const label = failed ?? (fnd && fnd.step !== 'done' ? stepLabel(fnd.step) : 'Architect');
    return {
      phase: 'plan',
      status: 'running',
      stage: label,
      stages: markStage(run.stages, label, { state: 'current', meta: 'resuming' }),
      notice: `Resumed at ${label}.`,
    };
  }

  const approved = run.stages.find((s) => s.label === 'Approve plan')?.state === 'done';
  if (!approved) {
    return {
      phase: 'gate',
      status: 'waiting',
      stage: 'Approval gate',
      stages: markStage(run.stages, 'Approve plan', { state: 'gate', note: { text: 'You', tone: 'warn' } }),
      notice: null,
    };
  }

  // the build restarts clean: nothing from the failed attempt (its patch, its QA, its review) is kept as if it had finished
  const { sandbox: _s, patch: _p, qa: _q, review: _r, patchText: _t, patchTruncated: _tt, branchPushed: _b, mode: _m, fallbackNotice: _f, ...keep } = art!;
  return {
    phase: 'build',
    status: 'running',
    stage: 'Dev',
    stages: run.stages.map((s): RunStage => (s.label === 'Dev' ? { label: 'Dev', state: 'current', meta: 'resuming' } : ['QA', 'Review'].includes(s.label) ? { label: s.label, state: 'pending' } : s)),
    notice: 'Resumed: Dev starts again from the approved plan.',
    artifacts: { ...keep, senders: [] },
    attempts: 0,
  };
}
