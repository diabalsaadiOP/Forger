import type { SandboxSession } from '../sandbox/sandbox-session.js';
import { CommandLog, groundQa, isTestCommand, qaTools, type RecordedCommand } from './sandbox-agents.js';
import type { SandboxQaOutput } from './schemas.js';

const out = (over: Partial<SandboxQaOutput> = {}): SandboxQaOutput => ({ verdict: 'pass', headline: 'All good', detail: 'Looks right.', issues: [], ...over });
const cmd = (command: string, exitCode = 0, over: Partial<RecordedCommand> = {}): RecordedCommand => ({ command, exitCode, timedOut: false, tail: '', ...over });

describe('isTestCommand: only a plain command whose exit code is the test result counts', () => {
  it.each(['npm test', 'npm run test', 'pnpm test', 'yarn test', 'npx vitest run', 'node --test', 'node --test test/', 'pytest -q', 'go test ./...', 'cargo test', 'cd backend && npm test', 'CI=1 npm test', 'npm test 2>&1', 'python -m pytest', 'npm --prefix backend test', 'npm --prefix backend run test', 'npm -C backend test', 'npm --silent test', 'npm --workspace=backend test', 'npm --workspace backend run test', 'pnpm -C backend test', 'pnpm --filter api run test', 'yarn --cwd backend test', 'npm test --prefix backend'])('counts %s', (c) => {
    expect(isTestCommand(c)).toBe(true);
  });
  it.each(['echo vitest', 'cat package.json', 'npm test || true', 'true; npm test', 'npm test | tail -5', 'ls && echo jest', 'echo $(npm test)', 'npm install', 'npm run build', 'grep test x', 'npm --prefix backend run build', 'npm --prefix backend run lint', 'npm --prefix test install', 'yarn --cwd test build', 'npm --prefix backend test || true', 'npm --prefix backend test | tail', 'npm --prefix backend', 'npm --prefix', 'npm config set test x'])('does not count %s', (c) => {
    expect(isTestCommand(c)).toBe(false);
  });
});

describe('groundQa: the verdict comes from the recorded commands', () => {
  it('a failing test command forces fail whatever the model said, keeping its text as detail and adding the output tail', () => {
    const g = groundQa(out({ verdict: 'pass', headline: 'All tests pass', detail: 'I believe it is fine.' }), [cmd('npm test', 1, { tail: 'AssertionError: 3 !== 4' })]);
    expect(g.verdict).toBe('fail');
    expect(g.headline).toBe('Tests failed: `npm test` exited 1');
    expect(g.detail).toContain('I believe it is fine.');
    expect(g.detail).toContain('AssertionError: 3 !== 4');
    expect(g.commands).toEqual([{ command: 'npm test', exitCode: 1, timedOut: false }]); // output stays server side
  });
  it('a timed out test command is a failure too', () => {
    expect(groundQa(out(), [cmd('npm test', 124, { timedOut: true })]).headline).toBe('Tests failed: `npm test` timed out');
  });
  it('one failing run among several test runs still fails', () => {
    expect(groundQa(out(), [cmd('npm test', 0), cmd('npm test', 2), cmd('npm test', 0)]).verdict).toBe('fail');
  });
  it('passing tests give a pass whose headline names the commands, not the model words', () => {
    const g = groundQa(out({ headline: 'Everything is wonderful' }), [cmd('ls'), cmd('npm test', 0)]);
    expect(g.verdict).toBe('pass');
    expect(g.headline).toBe('Tests passed: `npm test`');
  });
  it('the model can still fail a change whose tests pass', () => {
    const g = groundQa(out({ verdict: 'fail', headline: 'Edge case missing' }), [cmd('npm test', 0)]);
    expect(g).toMatchObject({ verdict: 'fail', headline: 'QA found issues despite passing tests: Edge case missing' });
  });
  it('no test command means no pass: unverified with a plain "No tests were run" headline', () => {
    const g = groundQa(out({ headline: 'Tests pass', detail: 'All tests passed.', noTestsReason: 'the project has no test script' }), [cmd('cat package.json'), cmd('echo vitest')]);
    expect(g.verdict).toBe('unverified');
    expect(g.headline).toBe('No tests were run: the project has no test script');
    expect(g.detail).not.toMatch(/pass/i); // a claim of passing tests is replaced
  });
  it('no commands at all, with a default reason; a model fail stays a fail', () => {
    expect(groundQa(out(), [])).toMatchObject({ verdict: 'unverified', headline: 'No tests were run: QA did not run a test command', commands: [] });
    expect(groundQa(out({ verdict: 'fail' }), []).verdict).toBe('fail');
  });
  it('a test hidden behind a pipe or "|| true" is not evidence', () => {
    expect(groundQa(out(), [cmd('npm test || true', 0)]).verdict).toBe('unverified');
  });
});

describe('qaTools: recording is done by the wrapper, not the model', () => {
  const session = {
    run: vi.fn(async (command: string) => (command === 'bad' ? Promise.reject(new Error('x')) : { exitCode: command.includes('fail') ? 3 : 0, stdout: 'out', stderr: 'err', truncated: false, timedOut: false })),
    readFile: vi.fn(),
    listFiles: vi.fn(),
    search: vi.fn(),
    writeFile: vi.fn(),
  } as unknown as SandboxSession;
  it('has no write_file; records each call that ran with exit code and a bounded tail', async () => {
    const log = new CommandLog();
    const tools = qaTools(session, undefined, log);
    expect(Object.keys(tools).sort()).toEqual(['list_files', 'read_file', 'run_command', 'search_files']);
    const exec = tools.run_command.execute as unknown as (i: { command: string }, o: never) => Promise<unknown>;
    await exec({ command: 'npm test' }, {} as never);
    await exec({ command: 'npm test fail' }, {} as never);
    await exec({ command: 'bad' }, {} as never); // the sandbox threw: returned as { error }, nothing recorded
    expect(log.commands.map((c) => [c.command, c.exitCode])).toEqual([
      ['npm test', 0],
      ['npm test fail', 3],
    ]);
    expect(log.commands[1]!.tail).toContain('err');
  });
  it('bounds what is kept', () => {
    const log = new CommandLog();
    log.record('x'.repeat(1000), { exitCode: 1, stdout: 'y'.repeat(10_000), stderr: '', timedOut: false });
    expect(log.commands[0]!.command.length).toBe(300);
    expect(log.commands[0]!.tail.length).toBeLessThanOrEqual(1500);
  });
});
