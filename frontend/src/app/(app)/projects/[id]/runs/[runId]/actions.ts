"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/lib/api";
import { parseDecision } from "@/lib/run-input";

export type ActionState = { error?: string; note?: string };

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

/** Approve the plan, or send it back to the architect. Sending back needs a reason. */
export async function decideRunAction(projectId: string, runId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseDecision(formData);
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

export async function cancelRunAction(projectId: string, runId: string): Promise<ActionState> {
  try {
    await api.cancelRun(runId);
  } catch (e) {
    return { error: message(e) };
  }
  revalidatePath(`/projects/${projectId}/runs/${runId}`);
  return {};
}
