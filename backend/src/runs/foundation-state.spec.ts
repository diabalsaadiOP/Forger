import { BadRequestException, ConflictException } from '@nestjs/common';
import { foundationStages } from '../pipeline/foundation-flow.js';
import { answerFoundation, approveFoundation, foundationGate, rejectFoundation } from './foundation-state.js';
import type { FoundationState, RunArtifacts, RunStage } from './runs.types.js';

const tail: RunStage[] = ['Architect', 'Approve plan', 'Dev', 'QA', 'Review'].map((label) => ({ label, state: 'pending' }));
const base = (over: Partial<FoundationState>): FoundationState => ({ kinds: ['business', 'authenticity', 'design'], interview: true, reason: 'first run', step: 'interview', rounds: 1, qa: [], approved: [], ...over });
const run = (state: FoundationState, status: 'waiting' | 'running' = 'waiting') => ({
  status,
  stages: [...foundationStages(state.kinds, state.interview), ...tail],
  artifacts: { workMs: 0, senders: [], graphSaved: [], foundation: state } as RunArtifacts,
});
const draft = (kind: 'business' | 'authenticity' | 'design') => ({ kind, title: 'T', content: '# doc' });

describe('foundationGate', () => {
  it('is the waiting gate only while waiting', () => {
    expect(foundationGate(run(base({ gate: 'answers' })))).toBe('answers');
    expect(foundationGate(run(base({ gate: 'answers' }), 'running'))).toBeNull();
    expect(foundationGate({ status: 'waiting', artifacts: { workMs: 0, senders: [], graphSaved: [] } })).toBeNull(); // the plan gate
  });
});

describe('answerFoundation', () => {
  const asking = base({ gate: 'answers', questions: [{ id: 'q1', text: 'Who is it for?', why: 'w' }, { id: 'q2', text: 'Which language?', why: 'w' }] });

  it('records the answers and stays on the Interview: the agent reads them and asks again until it is sure', () => {
    const t = answerFoundation(run({ ...asking, confidence: 62 }), [{ id: 'q1', text: ' Receptionists ' }]);
    expect(t.status).toBe('running');
    expect(t.stage).toBe('Interview');
    expect(t.artifacts.foundation).toMatchObject({ step: 'interview', confidence: 62 });
    expect(t.artifacts.foundation).not.toHaveProperty('gate');
    expect(t.artifacts.foundation).not.toHaveProperty('questions');
    expect(t.artifacts.foundation!.qa).toHaveLength(2);
    expect(t.stages[0]).toMatchObject({ label: 'Interview', state: 'current', meta: 'reviewing answers' });
  });

  it('with done the founder continues: the Interview finishes and the first document starts', () => {
    const t = answerFoundation(run({ ...asking, confidence: 62 }), [{ id: 'q1', text: ' Receptionists ' }], true);
    expect(t.status).toBe('running');
    expect(t.stage).toBe('Business');
    expect(t.artifacts.foundation).toMatchObject({ step: 'business', qa: [{ question: 'Who is it for?', answer: 'Receptionists' }, { question: 'Which language?', answer: "I don't know." }] });
    expect(t.artifacts.foundation).not.toHaveProperty('gate');
    expect(t.artifacts.foundation).not.toHaveProperty('questions');
    expect(t.stages.slice(0, 2).map((s) => [s.label, s.state])).toEqual([['Interview', 'done'], ['Business', 'current']]);
    expect(t.stages[0]!.meta).toBe('continued at 62%');
  });

  it('a follow-up from the Authenticity gate stays on Authenticity', () => {
    const t = answerFoundation(run(base({ ...asking, step: 'authenticity', approved: ['business'], rounds: 2 })), [{ id: 'q1', text: 'Arabic' }]);
    expect(t.stage).toBe('Authenticity');
    expect(t.artifacts.foundation!.step).toBe('authenticity');
  });

  it('refuses unknown question ids, and a run that is not waiting for answers', () => {
    expect(() => answerFoundation(run(asking), [{ id: 'q9', text: 'x' }])).toThrow(BadRequestException);
    expect(() => answerFoundation(run(base({ gate: 'review', draft: draft('business'), step: 'business' })), [])).toThrow(ConflictException);
    expect(() => answerFoundation(run(asking, 'running'), [])).toThrow(ConflictException);
  });

  it('bounds an answer', () => {
    const t = answerFoundation(run(asking), [{ id: 'q1', text: 'x'.repeat(5000) }]);
    expect(t.artifacts.foundation!.qa[0]!.answer.length).toBe(1000);
  });
});

describe('approveFoundation', () => {
  it('approves, hands the draft to the caller, and moves to the next document', () => {
    const t = approveFoundation(run(base({ step: 'business', gate: 'review', draft: draft('business'), interview: false })), 'Diab');
    expect(t.approved).toMatchObject({ kind: 'business' });
    expect(t.stage).toBe('Authenticity');
    expect(t.artifacts.foundation).toMatchObject({ step: 'authenticity', approved: ['business'] });
    expect(t.artifacts.foundation).not.toHaveProperty('draft');
    expect(t.stages.find((s) => s.label === 'Business')).toMatchObject({ state: 'done', meta: 'Diab' });
    expect(t.stages.find((s) => s.label === 'Authenticity')).toMatchObject({ state: 'current' });
  });

  it('after the last document the Architect starts', () => {
    const t = approveFoundation(run(base({ kinds: ['design'], interview: false, step: 'design', gate: 'review', draft: draft('design') })), 'Diab');
    expect(t.stage).toBe('Architect');
    expect(t.artifacts.foundation!.step).toBe('done');
    expect(t.stages.find((s) => s.label === 'Architect')).toMatchObject({ state: 'current', meta: 'running' });
  });

  it('refuses when nothing is waiting for review', () => {
    expect(() => approveFoundation(run(base({ gate: 'answers', questions: [] })), 'x')).toThrow(ConflictException);
    expect(() => approveFoundation(run(base({ step: 'business', gate: 'review', draft: draft('business') }), 'running'), 'x')).toThrow(ConflictException);
  });
});

describe('rejectFoundation', () => {
  it('keeps the draft and records why, so the agent can revise it', () => {
    const t = rejectFoundation(run(base({ step: 'design', kinds: ['design'], interview: false, gate: 'review', draft: draft('design') })), 'Too dark');
    expect(t).toMatchObject({ status: 'running', stage: 'Design', notice: 'Sent back: Too dark' });
    expect(t.artifacts.foundation).toMatchObject({ feedback: 'Too dark', draft: { kind: 'design' }, step: 'design' });
    expect(t.artifacts.foundation).not.toHaveProperty('gate');
    expect(t.stages.find((s) => s.label === 'Design')).toMatchObject({ state: 'current', meta: 'revising' });
  });
});
