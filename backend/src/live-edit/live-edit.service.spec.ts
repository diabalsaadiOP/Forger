import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockLanguageModelV4 } from 'ai/test';
import { LiveEditService, type LiveJob } from './live-edit.service.js';

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const sh = (dir: string, ...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();

type Script = (call: number) => { writes?: { path: string; content: string }[]; answer: object };

/** A model that writes the files of its script with write_file (one call each), then answers. */
function scripted(script: Script) {
  let call = 0;
  return new MockLanguageModelV4({
    doGenerate: async (o) => {
      const done = o.prompt.filter((m) => m.role === 'tool').length;
      if (done === 0) call++;
      const s = script(call);
      const writes = s.writes ?? [];
      if (done < writes.length) return { content: [{ type: 'tool-call', toolCallId: `c${call}-${done}`, toolName: 'write_file', input: JSON.stringify(writes[done]) }], finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage, warnings: [] };
      return { content: [{ type: 'text', text: JSON.stringify(s.answer) }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
    },
  });
}

describe('LiveEditService (a real git folder, a scripted model)', () => {
  let dir: string;
  let model: MockLanguageModelV4;
  const ids = { teamId: 't', projectId: 'p' };
  const service = () => new LiveEditService({ assertConnected: () => undefined, languageModel: () => model } as never, { record: async () => undefined });
  const finished = async (s: LiveEditService, job: LiveJob) => {
    for (let i = 0; i < 200; i++) {
      const j = s.list('k').find((x) => x.id === job.id)!;
      if (j.status === 'done') return j;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('the edit did not finish');
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'forger-live-'));
    sh(dir, 'init', '-q', '-b', 'main');
    writeFileSync(join(dir, 'a.ts'), 'export const title = "Hello";\n');
    sh(dir, 'add', '-A');
    sh(dir, 'commit', '-q', '-m', 'init');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('makes the change, reports the diff as it writes, and commits only that change', async () => {
    model = scripted(() => ({ writes: [{ path: 'a.ts', content: 'export const title = "Welcome back";\n' }], answer: { verdict: 'done', summary: 'Changed the title.' } }));
    const s = service();
    const job = await finished(s, await s.start('k', ids, dir, 'Change the title to Welcome back'));
    expect(job).toMatchObject({ outcome: 'committed', summary: 'Changed the title.' });
    const file = job.events.find((e) => e.type === 'file');
    expect(file).toMatchObject({ type: 'file', path: 'a.ts', isNew: false, added: 1, removed: 1 });
    expect(file && 'diff' in file && file.diff).toContain('-export const title = "Hello";\n+export const title = "Welcome back";');
    expect(readFileSync(join(dir, 'a.ts'), 'utf8')).toContain('Welcome back');
    expect(sh(dir, 'log', '-1', '--format=%s')).toBe('Live edit: Change the title to Welcome back');
    expect(sh(dir, 'status', '--porcelain')).toBe('');
    expect(job.commit?.sha).toBe(sh(dir, 'rev-parse', 'HEAD'));
  });

  it('undo reverts the commit with a new commit, and refuses once the folder has moved on', async () => {
    model = scripted(() => ({ writes: [{ path: 'a.ts', content: 'export const title = "Changed";\n' }], answer: { verdict: 'done', summary: 'x' } }));
    const s = service();
    const job = await finished(s, await s.start('k', ids, dir, 'Change it'));
    expect((await s.undo('k', dir, job.id)).outcome).toBe('undone');
    expect(readFileSync(join(dir, 'a.ts'), 'utf8')).toBe('export const title = "Hello";\n');
    expect(sh(dir, 'log', '--format=%s').split('\n')[0]).toContain('Revert');
    await expect(s.undo('k', dir, job.id)).rejects.toThrow('no change to undo');

    const job2 = await finished(s, await s.start('k', ids, dir, 'Change it again'));
    writeFileSync(join(dir, 'other.txt'), 'later\n');
    sh(dir, 'add', '-A');
    sh(dir, 'commit', '-q', '-m', 'later work');
    await expect(s.undo('k', dir, job2.id)).rejects.toThrow('moved on');
  });

  it('a request that is too big changes nothing, whatever the model had already written', async () => {
    model = scripted(() => ({ writes: [{ path: 'a.ts', content: 'half done\n' }], answer: { verdict: 'too_big', summary: '', reason: 'This needs a new page and a database.' } }));
    const s = service();
    const job = await finished(s, await s.start('k', ids, dir, 'Build a whole admin area'));
    expect(job).toMatchObject({ outcome: 'too_big', summary: 'This needs a new page and a database.' });
    expect(readFileSync(join(dir, 'a.ts'), 'utf8')).toBe('export const title = "Hello";\n');
    expect(sh(dir, 'status', '--porcelain')).toBe('');
  });

  it('a change that breaks the standards is sent back once; if it still breaks them it is undone exactly and not committed', async () => {
    const huge = `${Array.from({ length: 320 }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`;
    model = scripted(() => ({ writes: [{ path: 'big.ts', content: huge }], answer: { verdict: 'done', summary: 'Added a lot.' } }));
    const s = service();
    const job = await finished(s, await s.start('k', ids, dir, 'Add constants'));
    expect(job.outcome).toBe('rejected');
    expect(job.summary).toContain('big.ts has 320 lines');
    expect(job.events.filter((e) => e.type === 'check' && !e.ok)).toHaveLength(2); // sent back once, then undone
    expect(existsSync(join(dir, 'big.ts'))).toBe(false);
    expect(sh(dir, 'log', '--format=%s')).toBe('init');
  });

  it('the retry can fix it: the second attempt passes the check and is committed', async () => {
    const huge = `${Array.from({ length: 320 }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`;
    model = scripted((call) => ({ writes: [{ path: 'big.ts', content: call === 1 ? huge : 'export const small = 1;\n' }], answer: { verdict: 'done', summary: 'Added a constant.' } }));
    const s = service();
    const job = await finished(s, await s.start('k', ids, dir, 'Add a constant'));
    expect(job.outcome).toBe('committed');
    expect(readFileSync(join(dir, 'big.ts'), 'utf8')).toBe('export const small = 1;\n');
  });

  it('refuses to start in a folder with uncommitted work, or while another edit runs', async () => {
    model = scripted(() => ({ answer: { verdict: 'done', summary: 'x' } }));
    const s = service();
    writeFileSync(join(dir, 'a.ts'), 'my own unsaved edit\n');
    await expect(s.start('k', ids, dir, 'Anything')).rejects.toThrow('uncommitted changes');
    expect(readFileSync(join(dir, 'a.ts'), 'utf8')).toBe('my own unsaved edit\n'); // untouched
    sh(dir, 'checkout', '--', 'a.ts');
    const first = await s.start('k', ids, dir, 'One');
    await expect(s.start('k', ids, dir, 'Two')).rejects.toThrow('already being made');
    await finished(s, first);
  });

  it('a model failure leaves the folder as it was, with a safe message', async () => {
    model = new MockLanguageModelV4({ doGenerate: async () => { throw new Error('boom internal detail'); } });
    const s = service();
    const job = await finished(s, await s.start('k', ids, dir, 'Change it'));
    expect(job.outcome).toBe('failed');
    expect(job.summary).not.toContain('boom');
    expect(sh(dir, 'status', '--porcelain')).toBe('');
  });
});
