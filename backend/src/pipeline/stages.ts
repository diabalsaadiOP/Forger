import type { RunStage } from '../runs/runs.types.js';

// Pure helpers that build the stage list the UI renders. Labels are always Architect, Approve plan, Dev, QA, Review.

const pending = (label: string): RunStage => ({ label, state: 'pending' });
const set = (stages: RunStage[], label: string, next: Omit<RunStage, 'label'>): RunStage[] => stages.map((s) => (s.label === label ? { label, ...next } : s));

export const sentBackText = (n: number) => (n === 1 ? 'sent back once' : n === 2 ? 'sent back twice' : `sent back ${n} times`);

const count = (senders: string[], label: string) => senders.filter((s) => s === label).length;

export const stageArchitectDone = (stages: RunStage[], meta: string) =>
  set(set(stages, 'Architect', { state: 'done', meta }), 'Approve plan', {
    state: 'gate',
    note: { text: 'You', tone: 'warn' },
  });

/** Dev is working. After a send-back QA and Review wait again, keeping the note of who sent the work back. */
export function stageDevRunning(stages: RunStage[], attempt: number, senders: string[]): RunStage[] {
  const waiting = (label: string): Omit<RunStage, 'label'> => {
    const n = count(senders, label);
    return n ? { state: 'pending', note: { text: sentBackText(n), tone: 'warn' } } : { state: 'pending' };
  };
  return set(
    set(
      set(stages, 'Dev', {
        state: 'current',
        meta: attempt > 1 ? `attempt ${attempt}` : 'running',
      }),
      'QA',
      waiting('QA'),
    ),
    'Review',
    waiting('Review'),
  );
}

export const stageQaRunning = (stages: RunStage[], devMs: string) =>
  set(set(stages, 'Dev', { state: 'done', meta: devMs }), 'QA', {
    state: 'current',
    meta: 'running',
  });

export const stageReviewRunning = (stages: RunStage[], qaMs: string) =>
  set(set(stages, 'QA', { state: 'done', meta: qaMs }), 'Review', {
    state: 'current',
    meta: 'running',
  });

export function stagesDone(stages: RunStage[], attempts: number, senders: string[], reviewMeta: string): RunStage[] {
  const withNote = (label: string, meta: string | undefined): Omit<RunStage, 'label'> => {
    const n = count(senders, label);
    return {
      state: 'done',
      ...(meta ? { meta } : {}),
      ...(n ? { note: { text: sentBackText(n), tone: 'warn' as const } } : {}),
    };
  };
  const qa = stages.find((s) => s.label === 'QA')?.meta;
  const dev = stages.find((s) => s.label === 'Dev')?.meta;
  let next = set(stages, 'Dev', {
    state: 'done',
    ...(attempts > 1 ? { meta: `${attempts} attempts` } : dev ? { meta: dev } : {}),
  });
  next = set(next, 'QA', withNote('QA', qa === 'running' ? undefined : qa));
  return set(next, 'Review', withNote('Review', reviewMeta));
}

/** The stage that was working is marked done with a bad "failed" note; later stages stay pending. */
export function stagesFailed(stages: RunStage[], label: string): RunStage[] {
  return stages.map((s) => (s.label === label ? { label, state: 'done', note: { text: 'failed', tone: 'bad' } } : s.state === 'current' || s.state === 'gate' ? pending(s.label) : s));
}

/** Sets the meta text of one stage (the phase text the UI shows while the run works). */
export const stageMeta = (stages: RunStage[], label: string, meta: string): RunStage[] => stages.map((s) => (s.label === label ? { ...s, meta } : s));
