import type { RunRole } from "./api/types";

// Validation for the run server actions, kept pure so it can be tested. The server action is the trust boundary.
export const ROLES: RunRole[] = ["architect", "dev", "qa", "review"];
export const MAX_REQUEST = 4000;
export const MAX_NOTE = 1000;

export type StartRunParse =
  | { ok: true; request: string; personaId: string; models: Record<RunRole, string> }
  | { ok: false; error: string; request: string };

export function parseStartRun(form: FormData): StartRunParse {
  const request = String(form.get("request") ?? "").trim();
  if (!request) return { ok: false, error: "Describe the feature you want built.", request };
  if (request.length > MAX_REQUEST) return { ok: false, error: `Keep the request under ${MAX_REQUEST} characters.`, request };

  const personaId = String(form.get("persona") ?? "");
  const models = Object.fromEntries(ROLES.map((r) => [r, String(form.get(`model-${r}`) ?? "")])) as Record<RunRole, string>;
  if (!personaId || ROLES.some((r) => !models[r])) return { ok: false, error: "Pick a persona and a model for every role.", request };
  return { ok: true, request, personaId, models };
}

export type DecisionParse = { ok: true; intent: "approve" | "reject"; note: string } | { ok: false; error: string; note: string };

/** Approve the plan, or send it back to the architect (which needs a reason). */
export function parseDecision(form: FormData, subject: "plan" | "document" = "plan"): DecisionParse {
  const intent = String(form.get("intent") ?? "");
  const note = String(form.get("note") ?? "").trim();
  if (intent !== "approve" && intent !== "reject") return { ok: false, error: "Choose approve or send back.", note };
  if (note.length > MAX_NOTE) return { ok: false, error: `Keep the note under ${MAX_NOTE} characters.`, note };
  if (intent === "reject" && !note) return { ok: false, error: subject === "plan" ? "Say what the architect should change before sending the plan back." : "Say what should change before sending the document back.", note };
  return { ok: true, intent, note };
}
