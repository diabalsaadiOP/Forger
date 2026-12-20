import { INTERVIEW_PERSONA } from "./persona-input";
import type { AuthGate, RunDetail, FoundationKind } from "./api/types";

/** What the run page shows for the foundation workflow. Pure, so the mapping from stage and gate is tested. */
export type FoundationView =
  | { kind: "answers" }
  | { kind: "review" }
  | { kind: "empty" } // waiting at a gate with nothing to show (no questions, no draft)
  | { kind: "working" } // an agent of the workflow is writing
  | { kind: "none" }; // no foundation, or the workflow is past (plan gate and later)

export function foundationView(run: Pick<RunDetail, "status" | "foundation">): FoundationView {
  const f = run.foundation;
  if (!f) return { kind: "none" };
  if (run.status === "waiting" && f.gate === "answers") return f.questions?.length ? { kind: "answers" } : { kind: "empty" };
  if (run.status === "waiting" && f.gate === "review") return f.draft ? { kind: "review" } : { kind: "empty" };
  if (run.status === "running" && f.step !== "done") return { kind: "working" };
  return { kind: "none" };
}

const KIND = { business: "Business", authenticity: "Authenticity", design: "Design", research: "Research" } as const;

/** Heading for the working panel; null when the stage is not a foundation step. */
export function foundationWorking(stage: string, meta?: string): string | null {
  const s = stage.trim().toLowerCase();
  if (s === "interview") return /answers/i.test(meta ?? "") ? "Reading your answers…" : "Preparing the interview questions…";
  if (s === "research") return "Searching the web…";
  for (const [k, label] of Object.entries(KIND)) if (s === k) return `Writing the ${label} document…`;
  return null;
}

/** The one-line notes under the header: why nothing was written, or what this run approved. */
export function foundationNote(f: RunDetail["foundation"]): string | null {
  if (!f) return null;
  if (f.kinds.length === 0) return f.reason ? `Foundation: ${f.reason}` : null;
  if (f.step === "done" && f.approved.length) return `Approved this run: ${f.approved.map((k) => KIND[k]).join(", ")}`;
  return null;
}

/** Authenticity is scored 0 generic, 1 assumed, 2 evidenced; the page says the average is out of this. */
export const SCORE_WORD = ["Generic", "Assumed", "Evidenced"] as const;
export const scoreWord = (score: number) => SCORE_WORD[Math.max(0, Math.min(2, Math.round(score)))]!;
export const AVERAGE_OF = 2; // scores run 0..2; the server sends the rule texts, so this is the only place the scale is written

export const formatAverage = (average: number) => `${average.toFixed(2)} of ${AVERAGE_OF}`;

/** What would lift a gate that does not pass: the failing rules and the weakest dimensions. */
export function liftAdvice(gate: AuthGate): string {
  const rules = gate.rules.filter((r) => !r.ok).map((r) => `rule ${r.n}`);
  const weakest = gate.failing.slice(0, 3).map((d) => d.name);
  const parts = [];
  if (rules.length) parts.push(`it breaks ${rules.join(" and ")}`);
  if (weakest.length) parts.push(`raising ${weakest.join(", ")} from generic or assumed to evidenced would lift it`);
  return parts.join("; ") || "nothing is flagged";
}

export const CONFIDENCE_TARGET = 90; // the interview keeps asking until it is this sure, or the founder continues

/** The interview's confidence as a percent and a word (the bar never carries it by color alone). */
export function confidenceView(confidence: number | undefined): { percent: number; word: string } | null {
  if (typeof confidence !== "number" || Number.isNaN(confidence)) return null;
  const percent = Math.max(0, Math.min(100, Math.round(confidence)));
  return { percent, word: percent >= CONFIDENCE_TARGET ? "Confident" : percent >= 70 ? "Nearly there" : percent >= 40 ? "Getting there" : "Just starting" };
}

/** What the answers form sends: the typed answers, and `done` when the founder continues to the next step now. */
export function buildAnswerRequest(questions: { id: string }[], form: FormData, intent: string): { answers: { id: string; text: string }[]; done: boolean } {
  return { answers: collectAnswers(questions, form, false), done: intent === "continue" };
}

/** One answer per question that has text; a question left out is recorded by the server as "I don't know". */
export function collectAnswers(questions: { id: string }[], form: FormData, skip: boolean): { id: string; text: string }[] {
  if (skip) return [];
  return questions.flatMap((q) => {
    const text = String(form.get(`answer-${q.id}`) ?? "").trim();
    return text ? [{ id: q.id, text }] : [];
  });
}

export const MAX_ANSWER = 4000; // shortcut: client-side limit chosen here; the backend's own limit is not in the contract

/**
 * The Authenticity check above the draft already shows the pass rules and the 16-dimension table, so the markdown below it keeps only the
 * rules for builders and the design brief: everything from "## Profile and scores" on is dropped (the full document stays in the project).
 */
export function withoutScoreTables(markdown: string): string {
  const at = markdown.indexOf("## Profile and scores");
  return at < 0 ? markdown : markdown.slice(0, at).trimEnd();
}

export type FoundationPreviewRow = { label: string; text: string; runs: boolean };

/**
 * What the Business, Authenticity and Design workflow will do on a new run, for the New run form: the first run of a project writes everything,
 * the interview-based persona choice interviews again and rewrites Authenticity, and otherwise a triage decides after the run starts.
 */
export function foundationPreview(documents: { kind: FoundationKind; version: number }[], personaId: string, research?: { available: boolean }): FoundationPreviewRow[] {
  const have = new Map(documents.filter((d) => d.kind !== "research").map((d) => [d.kind, d.version]));
  const first = have.size === 0;
  const again = personaId === INTERVIEW_PERSONA;
  const interview: FoundationPreviewRow = first
    ? { label: "Interview", text: "Asks you what the repository and your documents do not answer", runs: true }
    : again
      ? { label: "Interview", text: "You chose the interview-based persona: it asks you again", runs: true }
      : { label: "Interview", text: "Only on a project's first run", runs: false };
  const docs = (["business", "authenticity", "design"] as const).map((kind): FoundationPreviewRow => {
    const label = kind[0]!.toUpperCase() + kind.slice(1);
    const v = have.get(kind);
    if (!v) return { label, text: "Not written yet: written on this run", runs: true };
    if (kind === "authenticity" && again) return { label, text: `Approved v${v}: rewritten from your answers, and the persona with it`, runs: true };
    return { label, text: `Approved v${v}: refreshed only if the change needs it`, runs: false };
  });
  // Research runs with the interview (same rule) and only when web search is on; the row is absent when the backend does not say.
  const found: FoundationPreviewRow[] = !research
    ? []
    : research.available
      ? [{ label: "Research", text: "Searches the web for what the interview leaves open", runs: interview.runs }]
      : [{ label: "Research", text: "Off: no search key is set (TAVILY_API_KEY in backend/.env)", runs: false }];
  return [interview, ...found, ...docs];
}
