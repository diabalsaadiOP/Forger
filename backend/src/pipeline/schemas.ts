import { z } from 'zod';

// Model output is untrusted input: every field is bounded, and it is stored as data only.
const short = (max: number) => z.string().trim().min(1).max(max);

export const MAX_FILES = 8;
export const MAX_SEND_BACKS = 2;

export const planSchema = z.object({
  approach: short(1200).describe('How the request will be built, 2 to 5 sentences. Use `backticks` for code names.'),
  changes: z.array(short(240)).min(1).max(6).describe('Concrete changes, one line each, naming the file or module.'),
  decision: z
    .object({ title: short(120), text: short(500) })
    .optional()
    .describe('Only when the plan makes a real design choice worth recording.'),
  rubric: z.array(short(200)).min(1).max(6).describe('Checkable rules the result must meet.'),
});
export type PlanOutput = z.infer<typeof planSchema>;

export const personaCheckSchema = z.object({
  rules: z
    .array(z.object({ rule: short(200), pass: z.boolean() }))
    .min(3)
    .max(5)
    .describe('3 to 5 rules derived from the persona summary, each scored against the plan.'),
});

/** A proposal written without repository access: paths may not exist, nothing here was run. */
export const devSchema = z.object({
  summary: short(600).describe('What the proposed patch does. It is a proposal: do not say it was applied, run or tested.'),
  files: z
    .array(
      z.object({
        path: short(200).describe('Relative path inside the repository. Never absolute, never contains `..`.'),
        kind: z.enum(['add', 'modify']),
        diff: z.string().trim().min(1).max(6000).describe('Unified diff text for this file (lines starting with +, - or a space).'),
      }),
    )
    .min(1)
    .max(MAX_FILES),
});
export type DevOutput = z.infer<typeof devSchema>;

export const qaSchema = z.object({
  testsRun: z.literal(false).describe('Always false: this is a desk check, no tests are run.'),
  verdict: z.enum(['pass', 'fail']),
  headline: short(160).describe('One line verdict of the desk check.'),
  detail: short(900),
  issues: z.array(short(300)).max(6),
});
export type QaOutput = z.infer<typeof qaSchema>;

/** Sandbox Dev: the files are the real diff, so the model only summarises. */
export const devSummarySchema = z.object({ summary: short(600).describe('What you changed and why, 1 to 3 sentences. Only claim what the tool results show.') });

/** Sandbox QA: the verdict is checked against the recorded commands by the pipeline, not trusted. */
export const sandboxQaSchema = z.object({
  verdict: z.enum(['pass', 'fail']),
  headline: short(160),
  detail: short(900),
  issues: z.array(short(300)).max(6),
  noTestsReason: short(200).optional().describe('When no test command could be run: why (no test script, runner missing, ...).'),
});
export type SandboxQaOutput = z.infer<typeof sandboxQaSchema>;

export const reviewSchema = z.object({
  verdict: z.enum(['approve', 'changes']),
  headline: short(160),
  notes: z.array(short(300)).max(6),
  foundationCheck: z.object({ verdict: z.enum(['pass', 'drift', 'profile_change']), note: short(300) }).optional(),
});
export type ReviewOutput = z.infer<typeof reviewSchema>;

/** Paths come from the model: keep only plain relative paths. */
export function safePath(path: string): boolean {
  return !path.startsWith('/') && !path.includes('\\') && !path.split('/').includes('..') && !/[\0\n\r]/.test(path);
}

/** Added and removed line counts from a unified diff (file header lines are not counted). */
export function countDiff(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) added++;
    else if (line.startsWith('-')) removed++;
  }
  return { added, removed };
}

const EXECUTION_CLAIM = /\b(tests?|suite|ci|build)\b[^.]*\b(pass(ed|es|ing)?|green|succeed(ed)?)\b|\b(ran|executed)\b|\bpushed\b/i;

/** QA's stored headline: always a desk check, always says no tests were run, never claims they passed. */
export function honestQaHeadline(verdict: 'pass' | 'fail', headline: string): string {
  const base = `Desk check ${verdict === 'pass' ? 'found no blocking issues' : 'found issues'} · no tests were run`;
  const text = headline.replace(/^desk check\s*[:·-]?\s*/i, '').trim();
  if (!text || EXECUTION_CLAIM.test(text) || /\bno tests\b/i.test(text)) return base;
  return `${base} · ${text}`;
}

/** Free text that may not claim execution; replaced rather than trusted. */
export function honestText(text: string, fallback: string): string {
  return EXECUTION_CLAIM.test(text) ? fallback : text;
}

export function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k tokens` : `${n} tokens`;
}

export function formatDuration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}
