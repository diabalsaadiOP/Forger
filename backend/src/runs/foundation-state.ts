import { BadRequestException, ConflictException } from '@nestjs/common';
import type { FoundationKind } from '../contracts/services.js';
import { INTERVIEW_LABEL, KIND_LABEL, markStage, nextStep, stageText } from '../pipeline/foundation-flow.js';
import { assertStatus } from './run-state.js';
import type { FoundationDraft, FoundationState, RunArtifacts, RunStage, RunStatus } from './runs.types.js';

// The founder's three moves at the Business, Authenticity and Design gates. Pure: the pipeline worker does the agent work afterwards.

type Current = { status: RunStatus; stages: RunStage[]; artifacts: RunArtifacts | null };
export type FoundationTransition = { status: RunStatus; stage: string; stages: RunStage[]; notice: string | null; artifacts: RunArtifacts };

const labelOf = (step: FoundationState['step']) => (step === 'interview' ? INTERVIEW_LABEL : step === 'done' ? 'Architect' : KIND_LABEL[step]);
const MAX_ANSWER = 1000;
const without = <T extends object, K extends keyof T>(o: T, ...keys: K[]): Omit<T, K> => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k as K))) as Omit<T, K>;

/** The gate the run waits at, or null when it waits at the plan approval (or is not waiting). */
export function foundationGate(run: Pick<Current, 'status' | 'artifacts'>): FoundationState['gate'] | null {
  return run.status === 'waiting' ? (run.artifacts?.foundation?.gate ?? null) : null;
}

function need(run: Current, gate: 'answers' | 'review'): { artifacts: RunArtifacts; state: FoundationState } {
  assertStatus(run.status, ['waiting']);
  const state = run.artifacts?.foundation;
  if (!state || state.gate !== gate) throw new ConflictException(gate === 'answers' ? 'This run is not waiting for answers.' : 'This run has no document waiting for review.');
  return { artifacts: run.artifacts!, state };
}

/** The stage the run is working on after `step`: that row becomes `current`; the Architect row when the workflow is done. */
function working(stages: RunStage[], step: FoundationState['step'], meta: string): RunStage[] {
  return markStage(stages, labelOf(step), { state: 'current', meta });
}

/** Answers to the interview questions (any question may be answered "I don't know"). */
/**
 * Answers to the questions. During the Interview the workflow asks again (the agent re-reads all the answers) unless `done`: the founder chose
 * to continue to the next step. A follow-up from the Authenticity gate always goes straight back to that document.
 */
export function answerFoundation(run: Current, answers: { id: string; text: string }[], done = false): FoundationTransition {
  const { artifacts, state } = need(run, 'answers');
  const questions = state.questions ?? [];
  const known = new Set(questions.map((q) => q.id));
  const bad = answers.find((a) => !known.has(a.id));
  if (bad) throw new BadRequestException(`There is no question "${bad.id}".`);
  const byId = new Map(answers.map((a) => [a.id, a.text.trim().slice(0, MAX_ANSWER)]));
  const qa = [...state.qa, ...questions.map((q) => ({ question: q.text, answer: byId.get(q.id) || "I don't know." }))];
  const leaving = state.step === 'interview' && done;
  const step = leaving ? nextStep(state.kinds, state.approved) : state.step;
  const stages = working(leaving ? markStage(run.stages, INTERVIEW_LABEL, { state: 'done', meta: `continued at ${state.confidence ?? '?'}%` }) : run.stages, step, state.step === 'interview' && !done ? 'reviewing answers' : 'running');
  const rest = without(state, 'gate', 'questions');
  return { status: 'running', stage: stageText(step), stages, notice: null, artifacts: { ...artifacts, foundation: { ...rest, step, qa } } };
}

/** Approves the draft: the caller stores it as the project's document, and the workflow moves on (to the Architect after the last one). */
export function approveFoundation(run: Current, approver: string): FoundationTransition & { approved: FoundationDraft } {
  const { artifacts, state } = need(run, 'review');
  const draft = state.draft;
  if (!draft) throw new ConflictException('This run has no document waiting for review.');
  const approvedKinds: FoundationKind[] = [...state.approved, draft.kind];
  const step = nextStep(state.kinds, approvedKinds);
  const stages = working(markStage(run.stages, KIND_LABEL[draft.kind], { state: 'done', meta: approver }), step, 'running');
  const rest = without(state, 'gate', 'draft', 'feedback');
  return {
    status: 'running',
    stage: step === 'done' ? 'Architect' : stageText(step),
    stages,
    notice: null,
    artifacts: { ...artifacts, foundation: { ...rest, step, approved: approvedKinds } },
    approved: draft,
  };
}

/** Sends the draft back with a reason: the same agent writes it again, seeing the previous draft and the reason. */
export function rejectFoundation(run: Current, reason: string): FoundationTransition {
  const { artifacts, state } = need(run, 'review');
  const rest = without(state, 'gate');
  return {
    status: 'running',
    stage: stageText(state.step),
    stages: working(run.stages, state.step, 'revising'),
    notice: `Sent back: ${reason}`,
    artifacts: { ...artifacts, foundation: { ...rest, feedback: reason } },
  };
}
