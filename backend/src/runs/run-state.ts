import { ConflictException } from '@nestjs/common';
import type { RunStage, RunStatus } from './runs.types.js';

export type RunTransition = { status: RunStatus; stage: string; stages: RunStage[]; notice: string | null };
type Current = { status: RunStatus; stages: RunStage[] };

const pending = (label: string): RunStage => ({ label, state: 'pending' });

/** Throws 409 unless the run is in one of the allowed statuses (ported from the frontend mock). */
export function assertStatus(status: RunStatus, allowed: RunStatus[]): void {
  if (!allowed.includes(status)) throw new ConflictException(`This run is ${status} and can no longer be changed.`);
}

// shortcut: approve and reject only move the state, the real pipeline (Dev, QA, Review) lands in M5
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

/** Stages of a freshly started run: architect finished, waiting at the plan approval gate. */
export function initialStages(): RunStage[] {
  return [
    { label: 'Architect', state: 'done' },
    { label: 'Approve plan', state: 'gate', note: { text: 'You', tone: 'warn' } },
    pending('Dev'),
    pending('QA'),
    pending('Review'),
  ];
}
