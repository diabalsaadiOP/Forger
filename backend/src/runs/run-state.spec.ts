import { ConflictException } from '@nestjs/common';
import { approve, cancel, waitingStages, reject } from './run-state.js';
import { rejectSchema, startRunSchema } from './runs.schemas.js';
import type { RunStatus } from './runs.types.js';

const run = (status: RunStatus) => ({ status, stages: waitingStages() });
const models = { architect: 'a', dev: 'b', qa: 'c', review: 'd' };

describe('run state machine', () => {
  it('approve moves a waiting run to Dev and records the note', () => {
    const next = approve(run('waiting'), 'use the portal kit', 'Diab');
    expect(next).toMatchObject({
      status: 'running',
      stage: 'Dev',
      notice: 'Note passed to Dev: use the portal kit',
    });
    expect(next.stages.find((s) => s.label === 'Approve plan')).toEqual({
      label: 'Approve plan',
      state: 'done',
      meta: 'Diab',
    });
    expect(next.stages.find((s) => s.label === 'Dev')).toMatchObject({
      state: 'current',
      meta: 'running',
    });
    expect(approve(run('waiting'), undefined, 'Diab').notice).toBeNull();
  });

  it('reject sends a waiting run back to the Architect', () => {
    const next = reject(run('waiting'), 'too broad');
    expect(next).toMatchObject({
      status: 'running',
      stage: 'Architect',
      notice: 'Sent back to Architect: too broad',
    });
    expect(next.stages.find((s) => s.label === 'Architect')).toMatchObject({
      state: 'current',
      meta: 'revising',
    });
    expect(next.stages.find((s) => s.label === 'Approve plan')?.state).toBe('pending');
  });

  it('cancel works when waiting or running and clears current and gate stages', () => {
    for (const status of ['waiting', 'running'] as const) {
      const next = cancel(run(status));
      expect(next).toMatchObject({ status: 'cancelled', stage: 'Cancelled' });
      expect(next.stages.some((s) => s.state === 'gate' || s.state === 'current')).toBe(false);
    }
  });

  it.each(['running', 'done', 'failed', 'cancelled'] as const)('approve and reject refuse a %s run with 409', (status) => {
    expect(() => approve(run(status), undefined, 'x')).toThrow(new ConflictException(`This run is ${status} and can no longer be changed.`));
    expect(() => reject(run(status), 'why')).toThrow(ConflictException);
  });

  it.each(['done', 'failed', 'cancelled'] as const)('cancel refuses a %s run with 409', (status) => {
    expect(() => cancel(run(status))).toThrow(`This run is ${status} and can no longer be changed.`);
  });
});

describe('request schemas', () => {
  const ok = { request: '  Add SSO  ', personaId: 'p', models };

  it('trims the request', () => {
    expect(startRunSchema.parse(ok).request).toBe('Add SSO');
  });

  it('rejects empty, blank and over-long requests, accepts exactly 4000', () => {
    expect(startRunSchema.safeParse({ ...ok, request: '   ' }).success).toBe(false);
    expect(startRunSchema.safeParse({ ...ok, request: 'x'.repeat(4001) }).success).toBe(false);
    expect(startRunSchema.safeParse({ ...ok, request: 'x'.repeat(4000) }).success).toBe(true);
  });

  it('requires a model for every role', () => {
    expect(startRunSchema.safeParse({ ...ok, models: { architect: 'a' } }).success).toBe(false);
  });

  it('requires a non-blank reject reason', () => {
    expect(rejectSchema.safeParse({ reason: '  ' }).success).toBe(false);
    expect(rejectSchema.safeParse({ reason: 'no' }).success).toBe(true);
  });
});
