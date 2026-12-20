import type { AuthGate, FoundationDraft, FoundationKind, FoundationQuestion, MockupScreen } from "./types";

// Sample content for the mock first-run flow (Interview -> Business -> Authenticity -> Design). The real documents come from the backend agents.
export const KIND_LABEL: Record<FoundationKind, string> = { business: "Business", authenticity: "Authenticity", design: "Design", research: "Research" };

export const QUESTIONS: FoundationQuestion[] = [
  { id: "q1", text: "Who is the first customer you are building this for, and what do they do today instead?", why: "The Business document starts from a real person and their current workaround." },
  { id: "q2", text: "What have customers said or paid so far that shows they want this?", why: "Authenticity scores evidence higher than assumptions." },
];

/** The interview: round 1 at 55% sure, round 2 at 72%, and 93% after round 2 is answered, which ends it. */
export const QUESTIONS_ROUND_2: FoundationQuestion[] = [
  { id: "r2q1", text: "Which tool do those customers use today, and what do they dislike about it?", why: "Naming the alternative lets the Authenticity document say why yours is different." },
  { id: "r2q2", text: "What would make a team pay for this in the first month?", why: "The Business document needs the first paid moment." },
];
export const INTERVIEW_CONFIDENCE = [55, 72, 93] as const;
export const INTERVIEW_UNDERSTOOD = [
  "Small engineering teams ship by hand and lose the reasons behind decisions.",
  "Teams keep decisions in chat threads; the first buyer is a team lead; the alternative is still unclear.",
  "A team lead buys to stop re-deriving context; the incumbent is a wiki nobody updates; the first paid moment is month one.",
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

const card = (title: string, body: string, accent: string) => `<div class="card" style="border-top:3px solid ${accent}"><h3>${title}</h3><p>${body}</p></div>`;
const page = (css: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:14px/1.5 system-ui,sans-serif;background:#0f1115;color:#e8eaee}h1,h2,h3,p{margin:0}${css}</style></head><body>${body}</body></html>`;

/** Three small self-contained screens (html and css, no scripts) for the mock Design review. */
export const MOCK_SCREENS: MockupScreen[] = [
  {
    name: "Projects",
    html: page(
      ".bar{display:flex;justify-content:space-between;align-items:center;padding:14px 22px;border-bottom:1px solid #262a33}.logo{font-weight:700;color:#ff7a45}.btn{background:#ff7a45;color:#1a0f0a;border-radius:8px;padding:8px 14px;font-weight:600}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px;padding:22px}.card{background:#171a21;border:1px solid #262a33;border-radius:10px;padding:16px}.card h3{font-size:15px;margin-bottom:6px}.card p{color:#9aa3b2;font-size:13px}.tag{display:inline-block;margin-top:10px;font-size:12px;color:#7dd3a0}",
      `<div class="bar"><span class="logo">Forger</span><span class="btn">New project</span></div><div class="grid">${card("Client portal", "1 run waiting for your approval", "#f5b941")}${card("Billing service", "Running · QA", "#5aa9ff")}${card("Forger", "Idle · last run 2 days ago", "#7dd3a0")}</div>`,
    ),
  },
  {
    name: "Run review",
    html: page(
      ".wrap{max-width:760px;margin:0 auto;padding:24px}h1{font-size:22px;margin-bottom:6px}.meta{color:#9aa3b2;margin-bottom:18px}.stage{display:flex;gap:8px;margin-bottom:18px}.s{flex:1;padding:8px;border-radius:8px;background:#171a21;border:1px solid #262a33;text-align:center;font-size:12px}.s.on{border-color:#f5b941;color:#f5b941}.plan{background:#171a21;border:1px solid #262a33;border-radius:10px;padding:18px}.plan h2{font-size:15px;margin-bottom:8px}.row{display:flex;gap:10px;margin-top:16px}.b{padding:9px 16px;border-radius:8px;font-weight:600}.p{background:#ff7a45;color:#1a0f0a}.q{border:1px solid #3a4050}",
      `<div class="wrap"><h1>Add SSO login with Google</h1><p class="meta">Waiting for your approval</p><div class="stage"><div class="s">Architect</div><div class="s on">Approve plan</div><div class="s">Dev</div><div class="s">QA</div></div><div class="plan"><h2>Approach</h2><p>Add Google as an OpenID Connect provider next to the existing login.</p><div class="row"><span class="b p">Approve and start Dev</span><span class="b q">Send back</span></div></div></div>`,
    ),
  },
  {
    name: "Chat",
    html: page(
      ".wrap{max-width:640px;margin:0 auto;padding:24px;display:flex;flex-direction:column;gap:14px}.me{align-self:flex-end;background:#232834;border-radius:12px 12px 4px 12px;padding:10px 14px}.ai{color:#c9d0dc}.who{color:#9aa3b2;font-size:12px;margin-bottom:4px}.src{display:inline-block;margin-top:8px;padding:3px 8px;border:1px solid #3a4050;border-radius:6px;font-size:12px;color:#9aa3b2}.box{margin-top:10px;border:1px solid #3a4050;border-radius:12px;padding:12px;color:#6b7383}",
      '<div class="wrap"><div class="me">How is session expiry handled today?</div><div class="ai"><div class="who">Architect · Claude Sonnet</div>Sessions expire after a fixed 8 hours. There is no idle timeout.<br><span class="src">Decision · ADR-019</span></div><div class="box">Ask about the code, past decisions…</div></div>',
    ),
  },
];

const CONTENT: Record<FoundationKind, string> = {
  research: `# Research

Findings from the web that fill what the interview left open.

## Findings

1. Teams that record decisions in a wiki update it for about a month, then stop.
2. Decision-record tools are usually adopted by one team lead before the rest of the team.
3. Pricing for similar developer tools sits between 20 and 60 per seat per month.

## Sources

- [Decision records in practice](https://example.com/decision-records)
- [Why wikis go stale](https://example.com/stale-wikis)
- [Developer tool pricing survey](https://example.com/pricing-survey)`,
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
  return { kind, title: kind === "research" ? "Research" : `${KIND_LABEL[kind]} document`, content, ...(kind === "authenticity" ? { gate: authGate() } : {}), ...(kind === "design" ? { screens: MOCK_SCREENS } : {}) };
}
