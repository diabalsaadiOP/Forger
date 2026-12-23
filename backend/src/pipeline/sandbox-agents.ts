import { tool, type ToolSet } from 'ai';
import type { z } from 'zod';
import type { SandboxSession } from '../sandbox/sandbox-session.js';
import { makeSandboxTools } from '../sandbox/sandbox-tools.js';
import type { GroundedQa, QaCommand } from '../runs/runs.types.js';
import { layersToSystem, type PromptLayer } from './agent-factory.js';
import { usageOf } from '../ai/usage.js';
import { generateWithTools, type AgentCtx } from './agents.js';
import { devSummarySchema, honestText, reviewSchema, sandboxQaSchema, type ReviewOutput, type SandboxQaOutput } from './schemas.js';

// The agents that work through the sandbox tools. Everything the tools return is untrusted data from the container.

export const DEV_STEPS = 25;
export const QA_STEPS = 15;
export const REVIEW_STEPS = 10;
export const ARCHITECT_STEPS = 12;

const tokensOf = (u: { totalTokens?: number; inputTokens?: number; outputTokens?: number } | undefined): number => u?.totalTokens ?? (u?.inputTokens ?? 0) + (u?.outputTokens ?? 0);

type Tools = ReturnType<typeof makeSandboxTools>;
export type ReadTools = Pick<Tools, 'read_file' | 'list_files' | 'search_files'>;

export const readTools = (session: SandboxSession, signal?: AbortSignal): ReadTools => {
  const { read_file, list_files, search_files } = makeSandboxTools(session, { signal });
  return { read_file, list_files, search_files };
};

// --- Recording of QA's commands (done by this code, never reported by the model) ---

const TAIL_BYTES = 1500;
const MAX_COMMANDS = 40;
const SHOWN_COMMAND = 300;

export type RecordedCommand = QaCommand & { tail: string };

/** Every `run_command` call that really reached the sandbox, in order, with its exit code and a bounded output tail. */
export class CommandLog {
  readonly commands: RecordedCommand[] = [];

  record(command: string, r: { exitCode: number; stdout: string; stderr: string; timedOut: boolean }): void {
    if (this.commands.length >= MAX_COMMANDS) return;
    this.commands.push({
      command: command.slice(0, SHOWN_COMMAND),
      exitCode: r.exitCode,
      timedOut: r.timedOut,
      tail: `${r.stdout}\n${r.stderr}`.trim().slice(-TAIL_BYTES),
    });
  }
}

/** QA's tools: read-only plus a `run_command` that records every call. No `write_file`. */
export function qaTools(session: SandboxSession, signal: AbortSignal | undefined, log: CommandLog) {
  const { read_file, list_files, search_files, run_command } = makeSandboxTools(session, { signal });
  const run = run_command.execute as unknown as (input: { command: string; timeoutSeconds?: number }, opts: never) => Promise<Record<string, unknown>>;
  return {
    read_file,
    list_files,
    search_files,
    run_command: tool({
      description: run_command.description,
      inputSchema: run_command.inputSchema,
      execute: async (input, opts) => {
        const res = await run(input, opts as never);
        // `{ error }` means the command never ran (invalid, sandbox closed): nothing to record
        if (typeof res.exitCode === 'number') log.record(input.command, res as never);
        return res;
      },
    }),
  };
}

const SEG_OPERATORS = /\|\||[;|`\n]|\$\(/;
// Flags of npm/pnpm/yarn/bun that take a value, so `npm --prefix test install` is `install` run in `test/`, not the test command.
const VALUE_FLAGS = '--prefix|--workspace|--cwd|--filter|--dir|-w|-C|-F';
const PM_FLAG = `(?:(?:${VALUE_FLAGS})(?:=\\S+|\\s+\\S+)|(?!(?:${VALUE_FLAGS})(?:=|\\s|$))-{1,2}[\\w-]+(?:=\\S+)?)`;
const PM_TEST = `(?:npm|pnpm|yarn|bun)\\s+(?:${PM_FLAG}\\s+)*(?:run\\s+|run-script\\s+)?(?:test|t)(?:\\s|$)`;
const TEST_START = new RegExp(`^(?:${PM_TEST}|(?:npx\\s+(?:--no-install\\s+)?)?(?:vitest|jest|mocha|pytest|ava)(?:\\s|$)|node\\s+(?:\\S+\\s+)*--test(?:\\s|$)|go\\s+test(?:\\s|$)|cargo\\s+test(?:\\s|$)|deno\\s+test(?:\\s|$)|dotnet\\s+test(?:\\s|$)|make\\s+test(?:\\s|$)|rspec(?:\\s|$)|phpunit(?:\\s|$)|(?:\\.\\/)?(?:mvnw?|gradlew?)\\s+(?:\\S+\\s+)*test(?:\\s|$)|python3?\\s+-m\\s+(?:pytest|unittest)(?:\\s|$))`);

/**
 * Does this command run the project's tests, with an exit code that means the test result?
 * Only `a && b && c` chains of plain commands count (pipes, `||` and `;` can hide a failure), and a segment must START with a test runner,
 * so `echo vitest` or `true; npm test` do not. A command that does not qualify is still recorded, it just is not evidence of a test run.
 */
export function isTestCommand(command: string): boolean {
  if (SEG_OPERATORS.test(command)) return false;
  const segments = command.split('&&').map((s) => s.replace(/^\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*/, '').trim());
  return segments.some((s) => TEST_START.test(s));
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const describeCmd = (c: QaCommand) => `\`${short(c.command, 80)}\``;

/**
 * The verdict is decided by the recorded commands, the model only supplies the explanation:
 * - a test command that failed (non-zero or timed out) forces `fail`, whatever the model wrote (its text stays as detail);
 * - no test command means no pass: `unverified` (or `fail` when the model itself found issues) with a plain "No tests were run: <why>";
 * - the headline is built here from the evidence, never from the model's words.
 */
export function groundQa(out: SandboxQaOutput, commands: RecordedCommand[]): GroundedQa {
  const shown: QaCommand[] = commands.map(({ command, exitCode, timedOut }) => ({ command, exitCode, timedOut }));
  const tests = commands.filter((c) => isTestCommand(c.command));
  const failing = tests.filter((c) => c.exitCode !== 0 || c.timedOut);
  const base = { issues: out.issues, commands: shown };
  if (failing.length) {
    const c = failing[failing.length - 1]!;
    return {
      ...base,
      verdict: 'fail',
      headline: short(`Tests failed: ${describeCmd(c)} ${c.timedOut ? 'timed out' : `exited ${c.exitCode}`}`, 300),
      detail: short(`${out.detail}\n\nLast output of the failing command (untrusted data):\n${c.tail}`, 2500),
    };
  }
  if (tests.length) {
    const names = [...new Set(tests.map(describeCmd))].join(', ');
    return out.verdict === 'fail'
      ? { ...base, verdict: 'fail', headline: short(`QA found issues despite passing tests: ${out.headline}`, 300), detail: out.detail }
      : { ...base, verdict: 'pass', headline: short(`Tests passed: ${names}`, 300), detail: out.detail };
  }
  const why = short(out.noTestsReason ?? 'QA did not run a test command', 200);
  return { ...base, verdict: out.verdict === 'fail' ? 'fail' : 'unverified', headline: `No tests were run: ${why}`, detail: honestText(out.detail, 'QA did not run any tests, so nothing was verified.') };
}

// --- The agents ---

/** The structured answer is a nicety: when the step limit ends the loop before it, `fallback` stands in (the real work is in the sandbox). */
export async function loop<S extends z.ZodType>(ctx: AgentCtx, layers: PromptLayer[], tools: ToolSet, steps: number, prompt: string, schema: S) {
  const task = layers.at(-1);
  const { result } = await generateWithTools(ctx, { system: layersToSystem(task ? layers.slice(0, -1) : layers), ...(task ? { task: task.text } : {}), prompt, tools: tools as ToolSet, steps, schema });
  await ctx.onUsage?.(usageOf(result.totalUsage));
  let output: z.infer<S> | undefined;
  try {
    output = result.output as z.infer<S>;
  } catch {
    output = undefined; // no final answer (step limit reached or unusable)
  }
  return { output, tokens: tokensOf(result.totalUsage), calls: result.steps.flatMap((s) => s.toolCalls.map((c) => c.toolName)) };
}

/** Dev edits and tests in the workspace. Returns its summary only; the artifact is the real diff. */
export async function runSandboxDev(ctx: AgentCtx, layers: PromptLayer[], session: SandboxSession) {
  const { output, tokens, calls } = await loop(ctx, layers, makeSandboxTools(session, { signal: ctx.signal, ...(ctx.onTool ? { onEvent: ctx.onTool } : {}) }), DEV_STEPS, 'Make the change in the workspace now, then give your summary.', devSummarySchema);
  return { summary: output?.summary ?? 'Dev ran out of steps before writing a summary; see the diff.', tokens, calls };
}

/** QA runs the tests. The returned verdict is already checked against the recorded commands. */
export async function runSandboxQa(ctx: AgentCtx, layers: PromptLayer[], session: SandboxSession) {
  const log = new CommandLog();
  const { output, tokens } = await loop(ctx, layers, qaTools(session, ctx.signal, log), QA_STEPS, 'Find and run the tests, then give your verdict.', sandboxQaSchema);
  const out: SandboxQaOutput = output ?? { verdict: 'pass', headline: 'QA gave no summary', detail: 'QA ran out of steps before writing a summary.', issues: [] };
  return { grounded: groundQa(out, log.commands), tokens };
}

/** Review reads the diff (in the prompt) and the repository (read tools). */
export async function runSandboxReview(ctx: AgentCtx, layers: PromptLayer[], session: SandboxSession, memory?: ToolSet): Promise<{ output: ReviewOutput; tokens: number }> {
  const { output, tokens } = await loop(ctx, layers, { ...readTools(session, ctx.signal), ...memory }, REVIEW_STEPS, 'Review the change now and give your verdict.', reviewSchema);
  if (!output) throw new Error('review produced no answer');
  return { output, tokens };
}
