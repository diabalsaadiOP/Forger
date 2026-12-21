import { MockLanguageModelV4 } from 'ai/test';

// A scripted mock model: prepared JSON per role, no network. The role is read from the system prompt.
export type Role = 'architect' | 'check' | 'dev' | 'qa' | 'review' | 'triage' | 'interview' | 'business' | 'authenticity' | 'design' | 'screenplan' | 'screen' | 'research';
export type Reply = object | { toolCall: { query: string }; /** The tool to call (default graph_search). */ tool?: string; /** The final answer after the tool result (default: the plan). */ finalAnswer?: object };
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

// The Business, Authenticity and Design workflow
export const triageSmall = { complexity: 'small', refresh: [], reason: 'A small change inside what the documents already describe.' };
export const interviewAsk = { confidence: 60, understood: 'Receptionists, but the language and the legal rules are unclear.', questions: [{ text: 'Who will use this day to day?', why: 'It decides the tone and the screens.' }, { text: 'Which languages must it support?', why: 'It decides the layout direction.' }] };
export const businessDoc = { title: 'Business documentation', markdown: '# Business\n\n## 1 Product summary\nA hotel desk tool for receptionists.\n\n## 3 Features\n### F-01 Check-in\nF-01-R1 The receptionist can check a guest in.\n' };
export const designDoc = { title: 'Design document', markdown: '# Design\n\n## 1 Screen list\n- Check-in screen (F-01)\n\n## 3 Style guide\nCalm, paper-like. Primary #0B6E4F.\n', tokens: { direction: 'ltr', lang: 'en', brandName: 'Hotel Desk', fontStyle: 'sans', radius: 10, density: 'comfortable', colors: { primary: '#0b6e4f', bg: '#f4f1ea', surface: '#fffdf8', text: '#26231d', muted: '#6d6558', border: '#e1dacb' } } };
/** A research run: one web_search, then a report citing one real result and one made-up link. */
export const researchRun = {
  toolCall: { query: 'Jordan data protection law hotels' },
  tool: 'web_search',
  finalAnswer: { title: 'Research', markdown: '# Research\n\n## What we looked for\n- The data law\n\n## Findings\n- Guest data is regulated: see [the law](https://example.gov.jo/pdpl) and [a made-up page](https://invented.example/law). Also https://invented.example/raw.\n\n## Still unknown\n- Retention periods\n' },
};
/** The interview once the answers are in: confident, nothing more to ask. */
export const interviewSure = { confidence: 95, understood: 'Clear enough to write the documents.', questions: [] };
/** The screens: a plan, then one drawing per screen (markup only: the stylesheet comes from the design kit). */
export const screenPlan = {
  screens: [
    { name: 'Check-in', purpose: 'Find the guest and check them in.', regions: ['Header', 'Guest list', 'Details form'], sampleData: 'Khaled Al-Ali, room 204, 180.000 JOD' },
    { name: 'Rooms', purpose: 'See the state of every room.', regions: ['Header', 'Filters', 'Room table'], sampleData: 'Room 101 free, 102 cleaning' },
  ],
};
/** A screen that passes the quality gate (see design-kit.ts screenIssues). `extra` is added inside the page, for tests that need to smuggle something in. */
export const goodScreen = (title: string, extra = '') => ({
  html: `<div class="app"><aside class="sidebar"><div class="brand"><span class="logo">H</span>Hotel Desk</div><nav class="nav"><a href="#" aria-current="page">${title}</a><a href="#">Rooms</a></nav></aside><main class="main"><header class="topbar"><div class="h3">Morning shift</div><button class="btn primary">New check-in</button></header><div class="content"><div class="page-header"><div class="stack"><h1 class="h1">${title}</h1><p class="muted">24 guests are expected before 6 pm today in Amman.</p></div></div><div class="grid cols-3"><div class="card stat"><span class="label">Arrivals</span><span class="value num">24</span></div><div class="card stat"><span class="label">Rooms ready</span><span class="value num">18</span></div><div class="card stat"><span class="label">Cleaning</span><span class="value num">7</span></div></div><div class="card flush"><div class="card-title">Guest list</div><table class="table"><thead><tr><th>Guest</th><th>Room</th><th>Status</th></tr></thead><tbody><tr><td>Khaled Al-Ali</td><td>204</td><td><span class="badge ok">Ready</span></td></tr><tr><td>Layla Haddad</td><td>311</td><td><span class="badge warn">Cleaning</span></td></tr><tr><td>Omar Yousef</td><td>310</td><td><span class="badge info">Expected</span></td></tr></tbody></table></div><div class="card"><div class="field"><label>Passport number</label><input class="input" value="N1234567"><span class="hint">Stored under the data protection law</span></div><div class="alert info">Ask for the guest's consent before saving.</div></div><div class="card"><div class="card-title">Payment</div><dl class="kv"><dt>Total</dt><dd class="num">180.000 JOD</dd><dt>Paid</dt><dd class="num">60.000 JOD</dd></dl><div class="progress"><span style="width:33%"></span></div><div class="row"><span class="chip active">Cash</span><span class="chip">Card</span></div></div>${extra}</div></main></div>`,
});
/** An authenticity draft: every dimension scored `score`, with `evidence` (none = assumptions). */
export const authenticityDraft = (score = 2, evidence: string | undefined = 'brief.md', over: object = {}) => ({
  dimensions: Array.from({ length: 16 }, (_, i) => ({ id: i + 1, summary: `Dimension ${i + 1} is specific`, always: [`ALWAYS ${i + 1}`], never: [`NEVER ${i + 1}`], score, ...(evidence ? { evidence } : {}) })),
  genericTest: [{ dimension: 1, generic: 'A generic hotel app', resolved: true, note: 'Names the receptionist role' }],
  designBrief: 'Calm, paper-like, signature: the room-key motif.',
  followUps: [],
  ...over,
});

/** Happy path for every role; override single roles by spreading. */
export const happy: Script = (role, call) =>
  ({ architect: plan, check, dev: patch, qa: qaPass, review: reviewOk, triage: triageSmall, interview: call === 1 ? interviewAsk : interviewSure, research: researchRun, business: businessDoc, authenticity: authenticityDraft(), design: designDoc, screenplan: screenPlan, screen: goodScreen(`Screen ${call}`) })[role];

function roleOf(prompt: readonly { role: string; content: unknown }[]): Role {
  const system = prompt
    .filter((m) => m.role === 'system')
    .map((m) => String(m.content))
    .join('\n');
  if (system.includes('You check a plan against a persona')) return 'check';
  const names = { architect: 'Architect', dev: 'Dev', qa: 'QA', review: 'Review', triage: 'Triage', interview: 'Interview', business: 'Business', authenticity: 'Authenticity', design: 'Design', screenplan: 'Screen planner', screen: 'Screen', research: 'Researcher' } as const;
  for (const role of Object.keys(names) as (keyof typeof names)[]) {
    if (system.includes(`Role: ${names[role]}.`)) return role;
  }
  throw new Error('unknown role in mock prompt');
}

/** `calls` counts model calls per role. Call `script` to throw (a model error) or wait on the abort signal. */
export function scriptedModel(getScript: () => Script) {
  const zero = (): Record<Role, number> => ({ architect: 0, check: 0, dev: 0, qa: 0, review: 0, triage: 0, interview: 0, business: 0, authenticity: 0, design: 0, screenplan: 0, screen: 0, research: 0 });
  const calls = zero();
  const prompts: string[] = [];
  /** The tool names each role was offered on each call, to prove who can use what. */
  const toolsOffered = Object.fromEntries(Object.keys(zero()).map((k) => [k, new Set<string>()])) as Record<Role, Set<string>>;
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
            content: [{ type: 'tool-call', toolCallId: 'call-1', toolName: reply.tool ?? 'graph_search', input: JSON.stringify(reply.toolCall) }],
            finishReason: { unified: 'tool-calls', raw: 'tool-calls' },
            usage,
            warnings: [],
          };
        }
        return { content: [{ type: 'text', text: JSON.stringify(reply.finalAnswer ?? plan) }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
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
