import { MockLanguageModelV4 } from 'ai/test';

// A scripted mock model: prepared JSON per role, no network. The role is read from the system prompt.
export type Role = 'architect' | 'check' | 'dev' | 'qa' | 'review';
export type Reply = object | { toolCall: { query: string } };
export type Script = (role: Role, call: number, signal: AbortSignal | undefined) => Reply | Promise<Reply>;

const usage = { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 50, text: 50, reasoning: 0 } };

export const plan = {
  approach: 'Add a `ThemeToggle` to the settings page and persist the choice.',
  changes: ['`settings/theme-toggle.tsx`: new toggle', '`layout.tsx`: read the stored theme'],
  decision: { title: 'Store theme in localStorage', text: 'No server round trip is needed for a visual preference.' },
  rubric: ['Uses design tokens', 'Keyboard accessible'],
};
export const patch = {
  summary: 'Adds the toggle component and wires it into the layout.',
  files: [
    { path: 'src/settings/theme-toggle.tsx', kind: 'add', diff: '--- /dev/null\n+++ b/src/settings/theme-toggle.tsx\n+export const a = 1;\n+export const b = 2;\n+export const c = 3;' },
    { path: 'src/layout.tsx', kind: 'modify', diff: '--- a/src/layout.tsx\n+++ b/src/layout.tsx\n-const t = 1;\n+const t = 2;\n+const u = 3;' },
  ],
};
export const qaPass = { testsRun: false, verdict: 'pass', headline: 'Plan covered, no blocking issues', detail: 'Every planned change appears in the patch.', issues: [] };
export const qaFail = {
  testsRun: false,
  verdict: 'fail',
  headline: 'Layout change is missing a null check',
  detail: 'The layout reads a value that can be undefined.',
  issues: ['null check missing'],
};
export const reviewOk = { verdict: 'approve', headline: 'Approved with one note', notes: ['Consider a reduced-motion variant'] };
export const reviewChanges = { verdict: 'changes', headline: 'Naming is inconsistent', notes: ['rename `t` to `theme`'] };
export const check = {
  rules: [
    { rule: 'Formal tone', pass: true },
    { rule: 'Tokens only', pass: true },
    { rule: 'No inline styles', pass: false },
  ],
};

/** Happy path for every role; override single roles by spreading. */
export const happy: Script = (role) => ({ architect: plan, check, dev: patch, qa: qaPass, review: reviewOk })[role];

function roleOf(prompt: readonly { role: string; content: unknown }[]): Role {
  const system = prompt
    .filter((m) => m.role === 'system')
    .map((m) => String(m.content))
    .join('\n');
  if (system.includes('You check a plan against a persona')) return 'check';
  for (const role of ['architect', 'dev', 'qa', 'review'] as const) {
    if (system.includes(`Role: ${{ architect: 'Architect', dev: 'Dev', qa: 'QA', review: 'Review' }[role]}.`)) return role;
  }
  throw new Error('unknown role in mock prompt');
}

/** `calls` counts model calls per role. Call `script` to throw (a model error) or wait on the abort signal. */
export function scriptedModel(getScript: () => Script) {
  const calls: Record<Role, number> = { architect: 0, check: 0, dev: 0, qa: 0, review: 0 };
  const prompts: string[] = [];
  /** The tool names each role was offered on each call, to prove who can use what. */
  const toolsOffered: Record<Role, Set<string>> = { architect: new Set(), check: new Set(), dev: new Set(), qa: new Set(), review: new Set() };
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      const role = roleOf(options.prompt);
      for (const t of options.tools ?? []) toolsOffered[role].add(t.name);
      prompts.push(options.prompt.map((m) => JSON.stringify(m.content)).join('\n'));
      const reply = await getScript()(role, ++calls[role], options.abortSignal);
      if ('toolCall' in reply) {
        const alreadyCalled = options.prompt.some((m) => m.role === 'tool');
        if (!alreadyCalled) {
          return {
            content: [{ type: 'tool-call', toolCallId: 'call-1', toolName: 'graph_search', input: JSON.stringify(reply.toolCall) }],
            finishReason: { unified: 'tool-calls', raw: 'tool-calls' },
            usage,
            warnings: [],
          };
        }
        return { content: [{ type: 'text', text: JSON.stringify(plan) }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
      }
      return { content: [{ type: 'text', text: JSON.stringify(reply) }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
    },
  });
  return { model, calls, prompts, toolsOffered };
}

/** Resolves after `ms`, or rejects when the signal aborts (like a real model call would). */
export const waitOrAbort = (ms: number, signal: AbortSignal | undefined) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    });
  });
