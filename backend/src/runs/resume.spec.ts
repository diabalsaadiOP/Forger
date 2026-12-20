import { ConflictException } from '@nestjs/common';
import { foundationStages } from '../pipeline/foundation-flow.js';
import { resume } from './run-state.js';
import type { FoundationState, RunArtifacts, RunStage } from './runs.types.js';

const tail = (over: Record<string, Partial<RunStage>> = {}): RunStage[] =>
  ['Architect', 'Approve plan', 'Dev', 'QA', 'Review'].map((label) => ({ label, state: 'pending', ...over[label] }) as RunStage);
const art = (over: Partial<RunArtifacts> = {}): RunArtifacts => ({ workMs: 5, senders: ['QA'], graphSaved: ['plan'], ...over });
const plan = { approach: 'a', changes: ['c'], rubric: [] };
const fnd = (over: Partial<FoundationState>): FoundationState => ({ kinds: ['business', 'authenticity', 'design'], interview: true, reason: 'r', step: 'business', rounds: 1, qa: [], approved: [], ...over });

describe('resume', () => {
  it('only a failed or cancelled run can be resumed', () => {
    for (const status of ['running', 'waiting', 'done'] as const) expect(() => resume({ status, stages: tail(), artifacts: art() })).toThrow(ConflictException);
  });

  it('a run that failed in a foundation agent runs that step again from the stored state', () => {
    const stages = [...foundationStages(['business', 'design'], false).map((s) => (s.label === 'Business' ? ({ label: 'Business', state: 'done', note: { text: 'failed', tone: 'bad' } } as RunStage) : s)), ...tail()];
    const t = resume({ status: 'failed', stages, artifacts: art({ foundation: fnd({ kinds: ['business', 'design'], interview: false }) }) });
    expect(t).toMatchObject({ phase: 'plan', status: 'running', stage: 'Business', notice: 'Resumed at Business.' });
    expect(t.stages.find((s) => s.label === 'Business')).toEqual({ label: 'Business', state: 'current', meta: 'resuming' });
  });

  it('a run that failed in the Architect (no plan yet) runs the Architect again', () => {
    const stages = tail({ Architect: { state: 'done', note: { text: 'failed', tone: 'bad' } } });
    expect(resume({ status: 'failed', stages, artifacts: art() })).toMatchObject({ phase: 'plan', stage: 'Architect' });
  });

  it('cancelled while waiting at a foundation gate: back at the same gate with the same questions or draft, nothing launched', () => {
    const asking = resume({ status: 'cancelled', stages: [...foundationStages(['business'], true).map((s) => ({ ...s, state: 'pending' as const })), ...tail()], artifacts: art({ foundation: fnd({ step: 'interview', gate: 'answers', questions: [{ id: 'q1', text: 'Who?', why: 'w' }] }) }) });
    expect(asking).toMatchObject({ phase: 'gate', status: 'waiting', stage: 'Interview questions' });
    expect(asking.stages.find((s) => s.label === 'Interview')).toMatchObject({ state: 'gate' });
    const review = resume({ status: 'cancelled', stages: [...foundationStages(['business'], false), ...tail()], artifacts: art({ foundation: fnd({ interview: false, kinds: ['business'], gate: 'review', draft: { kind: 'business', title: 't', content: 'c' } }) }) });
    expect(review).toMatchObject({ phase: 'gate', status: 'waiting', stage: 'Business review' });
  });

  it('cancelled at the plan approval gate: back at the approval gate, it does not start Dev by itself', () => {
    const t = resume({ status: 'cancelled', stages: tail({ Architect: { state: 'done' } }), artifacts: art({ plan }) });
    expect(t).toMatchObject({ phase: 'gate', status: 'waiting', stage: 'Approval gate' });
    expect(t.stages.find((s) => s.label === 'Approve plan')).toMatchObject({ state: 'gate' });
  });

  it('failed after the plan was approved: Dev starts again from the approved plan with a clean build', () => {
    const stages = tail({ Architect: { state: 'done' }, 'Approve plan': { state: 'done', meta: 'Diab' }, Dev: { state: 'done', note: { text: 'failed', tone: 'bad' } } });
    const t = resume({ status: 'failed', stages, artifacts: art({ plan, mode: 'sandbox', patchText: 'old diff', patchTruncated: false, branchPushed: false, qa: { testsRun: false, verdict: 'fail', headline: 'h', detail: 'd', issues: [] }, senders: ['QA', 'QA'] }) });
    expect(t).toMatchObject({ phase: 'build', status: 'running', stage: 'Dev', attempts: 0, notice: 'Resumed: Dev starts again from the approved plan.' });
    expect(t.artifacts).toMatchObject({ plan, senders: [], workMs: 5 });
    for (const gone of ['mode', 'patchText', 'qa', 'sandbox', 'branchPushed']) expect(t.artifacts).not.toHaveProperty(gone);
    expect(t.stages.find((s) => s.label === 'Dev')).toEqual({ label: 'Dev', state: 'current', meta: 'resuming' });
    expect(t.stages.find((s) => s.label === 'Approve plan')).toMatchObject({ state: 'done', meta: 'Diab' }); // the approval stands
  });
});
