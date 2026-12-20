"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/lib/api";
import { collectAnswers, MAX_ANSWER } from "@/lib/foundation";
import { parseDecision } from "@/lib/run-input";

export type ActionState = { error?: string; note?: string; answers?: Record<string, string> };

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

/** Approve the plan, or send it back to the architect. Sending back needs a reason. */
export async function decideRunAction(projectId: string, runId: string, subject: "plan" | "document", _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseDecision(formData, subject === "document" ? "document" : "plan");
  if (!parsed.ok) return { error: parsed.error, note: parsed.note };
  const { intent, note } = parsed;

  try {
    if (intent === "approve") await api.approveRun(runId, note || undefined);
    else await api.rejectRun(runId, note);
  } catch (e) {
    return { error: message(e), note };
  }
  revalidatePath(`/projects/${projectId}/runs/${runId}`);
  return {};
}

/** Sends the founder's answers to the foundation interview; `skip` sends none, which the server records as "I don't know". */
export async function answerRunAction(projectId: string, runId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const run = await api.getRun(runId);
  if (!run || run.projectId !== projectId) return { error: "This run no longer exists." };
  const answers = collectAnswers(run.foundation?.questions ?? [], formData, formData.get("intent") === "skip");
  const kept = Object.fromEntries(answers.map((a) => [a.id, a.text])); // so a failed send does not lose what was typed
  if (answers.some((a) => a.text.length > MAX_ANSWER)) return { error: `Keep each answer under ${MAX_ANSWER} characters.`, answers: kept };
  try {
    await api.answerRun(runId, answers);
  } catch (e) {
    return { error: message(e), answers: kept };
  }
  revalidatePath(`/projects/${projectId}/runs/${runId}`);
  return {};
}

export async function cancelRunAction(projectId: string, runId: string): Promise<ActionState> {
  try {
    await api.cancelRun(runId);
  } catch (e) {
    return { error: message(e) };
  }
  revalidatePath(`/projects/${projectId}/runs/${runId}`);
  return {};
}
