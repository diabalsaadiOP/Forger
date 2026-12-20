import type { AuthGate, RunDetail } from "./api/types";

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

const KIND = { business: "Business", authenticity: "Authenticity", design: "Design" } as const;

/** Heading for the working panel; null when the stage is not a foundation step. */
export function foundationWorking(stage: string): string | null {
  const s = stage.trim().toLowerCase();
  if (s === "interview") return "Preparing the interview questions…";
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
