import { MockLanguageModelV4 } from 'ai/test';
import { check, patch, plan, qaPass, reviewOk, triageSmall } from './scripted-model.js';

// A scripted model for the tool-using agents. Each model call answers one step of a loop: a tool call, or the final structured answer.
// The step is the number of tool results already in the prompt, so the script is a plain function of (role, call, step).

export type SbRole = 'architect' | 'check' | 'dev' | 'qa' | 'review' | 'triage';
export type SbStep = { tool: string; input: object } | { final: object };
export type SbScript = (c: { role: SbRole; call: number; step: number; prompt: string; tools: boolean; signal: AbortSignal | undefined }) => SbStep | Promise<SbStep>;

const usage = { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 50, text: 50, reasoning: 0 } };

function roleOf(prompt: readonly { role: string; content: unknown }[]): SbRole {
  const system = prompt
    .filter((m) => m.role === 'system')
    .map((m) => String(m.content))
    .join('\n');
  if (system.includes('You check a plan against a persona')) return 'check';
  for (const [role, name] of [['architect', 'Architect'], ['dev', 'Dev'], ['qa', 'QA'], ['review', 'Review'], ['triage', 'Triage']] as const) if (system.includes(`Role: ${name}.`)) return role;
  throw new Error('unknown role in mock prompt');
}

export const devSummary = { summary: 'Changed the sum function as planned.' };
export const qaVerdict = (over: object = {}) => ({ verdict: 'pass', headline: 'Looks right', detail: 'The change matches the plan.', issues: [], ...over });

/** Dev writes one file then summarises; QA runs `npm test` then answers; Review approves; the Architect answers at once. */
export const sandboxHappy: SbScript = ({ role, step, tools }) => {
  switch (role) {
    case 'architect':
      return { final: plan };
    case 'check':
      return { final: check };
    case 'triage':
      return { final: triageSmall };
    case 'dev':
      if (!tools) return { final: patch }; // the text-only fallback asks for a proposal, with no tools
      return step === 0 ? { tool: 'write_file', input: { path: 'src/sum.js', content: 'exports.sum = (a, b) => a + b + 0;\n' } } : { final: devSummary };
    case 'qa':
      if (!tools) return { final: qaPass };
      return step === 0 ? { tool: 'run_command', input: { command: 'npm test' } } : { final: qaVerdict() };
    case 'review':
      return { final: reviewOk };
  }
};

export function sandboxModel(getScript: () => SbScript) {
  const calls: Record<SbRole, number> = { architect: 0, check: 0, dev: 0, qa: 0, review: 0, triage: 0 };
  const prompts: { role: SbRole; text: string }[] = [];
  let n = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      const role = roleOf(options.prompt);
      const step = options.prompt.filter((m) => m.role === 'tool').length;
      if (step === 0) calls[role]++;
      const text = options.prompt.map((m) => JSON.stringify(m.content)).join('\n');
      if (step === 0) prompts.push({ role, text });
      const s = await getScript()({ role, call: calls[role], step, prompt: text, tools: (options.tools?.length ?? 0) > 0, signal: options.abortSignal });
      if ('tool' in s) {
        return { content: [{ type: 'tool-call', toolCallId: `call-${++n}`, toolName: s.tool, input: JSON.stringify(s.input) }], finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage, warnings: [] };
      }
      return { content: [{ type: 'text', text: JSON.stringify(s.final) }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
    },
  });
  return { model, calls, prompts };
}
