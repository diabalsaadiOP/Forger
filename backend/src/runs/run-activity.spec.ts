import { RunActivity } from './run-activity.js';

describe('RunActivity', () => {
  it('keeps the newest entries of a run, in order, and forgets a run on clear', () => {
    const a = new RunActivity();
    for (let i = 0; i < 70; i++) a.record('run-1', { text: `Wrote f${i}.ts`, path: `f${i}.ts` });
    const list = a.list('run-1');
    expect(list).toHaveLength(60);
    expect(list[0]!.text).toBe('Wrote f10.ts');
    expect(list.at(-1)!.text).toBe('Wrote f69.ts');
    a.clear('run-1');
    expect(a.list('run-1')).toEqual([]);
  });
  it('drops the oldest run when too many are kept', () => {
    const a = new RunActivity();
    for (let i = 0; i < 45; i++) a.record(`run-${i}`, { text: 'x' });
    expect(a.list('run-0')).toEqual([]);
    expect(a.list('run-44')).toHaveLength(1);
  });
});
