import type { AuthGate, FoundationDraft, FoundationKind, FoundationQuestion } from "./types";

// Sample content for the mock first-run flow (Interview -> Business -> Authenticity -> Design). The real documents come from the backend agents.
export const KIND_LABEL: Record<FoundationKind, string> = { business: "Business", authenticity: "Authenticity", design: "Design" };

export const QUESTIONS: FoundationQuestion[] = [
  { id: "q1", text: "Who is the first customer you are building this for, and what do they do today instead?", why: "The Business document starts from a real person and their current workaround." },
  { id: "q2", text: "What have customers said or paid so far that shows they want this?", why: "Authenticity scores evidence higher than assumptions." },
];

const DIMENSIONS: [string, string, number, string][] = [
  ["Problem is real", "Customer", 2, "Three customers described the same pain unprompted."],
  ["Customer is named", "Customer", 1, "A segment is named, not a person or company."],
  ["Willingness to pay", "Market", 1, "Assumed from competitor pricing."],
  ["Alternatives known", "Market", 0, "No alternative is named."],
  ["Unique insight", "Product", 1, "Plausible, not yet tested."],
  ["Solution fits problem", "Product", 2, "The workflow matches what customers described."],
  ["Distribution path", "Market", 1, "One channel is guessed."],
  ["Unit economics", "Business", 0, "No cost or price figures."],
  ["Competitive moat", "Business", 1, "Stated, not argued."],
  ["Technical feasibility", "Product", 1, "Similar stacks exist; no spike yet."],
  ["Founder-market fit", "Team", 2, "Founder has run this workflow for years."],
  ["Evidence of demand", "Evidence", 0, "No pre-orders, waitlist or interviews recorded."],
  ["Risks named", "Evidence", 1, "Two risks listed without owners."],
  ["Success metrics", "Business", 1, "Metrics listed, no targets."],
  ["Voice is the founder's", "Design", 1, "Mix of founder phrasing and stock phrases."],
  ["Not template-generic", "Design", 2, "Specific to this product."],
];

export function authGate(): AuthGate {
  const dimensions = DIMENSIONS.map(([name, lens, score, summary], i) => ({ id: i + 1, name, lens, score, summary }));
  const average = Math.round((dimensions.reduce((a, d) => a + d.score, 0) / dimensions.length) * 100) / 100;
  return {
    passed: false,
    average,
    rules: [
      { n: 1, text: "No more than three dimensions score 0", ok: true },
      { n: 2, text: "The average of all 16 is at least 1.5 of 2", ok: average >= 1.5 },
      { n: 3, text: "Every dimension has a one-line summary", ok: true },
      { n: 4, text: "The weakest dimensions are listed for follow-up", ok: true },
    ],
    failing: dimensions.filter((d) => d.score === 0).map(({ id, name, score }) => ({ id, name, score })),
    dimensions,
  };
}

const CONTENT: Record<FoundationKind, string> = {
  business: `# Business document

## Who it is for

Small **engineering teams** that ship features by hand and lose the *why* behind each decision.

## What they do today

- Keep decisions in chat threads
- Re-derive context every time someone new joins

## Offer

| Plan | Price | Includes |
| --- | --- | --- |
| Team | 49 per month | Runs, chat, knowledge graph |
| Studio | 149 per month | Everything in Team, more projects |

Use \`forger run\` to start. See [the plan](https://example.com/plan) for pricing detail.`,
  authenticity: `# Authenticity document

The idea is grounded in the founder's own experience. Demand evidence is thin: no pre-orders or recorded interviews yet.

## Weakest areas

1. Alternatives are not named
2. No unit economics
3. No evidence of demand`,
  design: `# Design document

## Principles

- Calm, dense, dark first
- Every status has a word and an icon

## Voice

Plain and direct. No exclamation marks.`,
};

export function draftFor(kind: FoundationKind, feedback?: string): FoundationDraft {
  const content = feedback ? `${CONTENT[kind]}\n\n## Revised\n\nChanged after your note: ${feedback}` : CONTENT[kind];
  return { kind, title: `${KIND_LABEL[kind]} document`, content, ...(kind === "authenticity" ? { gate: authGate() } : {}) };
}
