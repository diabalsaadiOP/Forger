import { SandboxError } from './sandbox.types.js';
import { makeSandboxTools, type ToolEvent } from './sandbox-tools.js';

const call = <T>(t: { execute?: unknown }, input: unknown): Promise<T> => (t.execute as (i: unknown, o: unknown) => Promise<T>)(input, {});

describe('makeSandboxTools events', () => {
  it('reports each successful write with its line count and each command, and nothing for a refused write', async () => {
    const events: ToolEvent[] = [];
    const session = {
      writeFile: async (path: string) => {
        if (path.startsWith('.git')) throw new SandboxError('not allowed');
        return { bytes: 1 };
      },
      run: async () => ({ exitCode: 0, stdout: '', stderr: '', truncated: false, timedOut: false }),
    };
    const tools = makeSandboxTools(session as never, { onEvent: (e) => events.push(e) });
    await call(tools.write_file, { path: 'src/a.ts', content: 'one\ntwo\nthree\n' });
    await call(tools.write_file, { path: '.git/config', content: 'x' });
    await call(tools.run_command, { command: 'npm test' });
    expect(events).toEqual([{ tool: 'write_file', path: 'src/a.ts', lines: 3 }, { tool: 'run_command', command: 'npm test' }]);
  });
});
