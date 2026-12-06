"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/lib/api";

export type ActionState = { error?: string; note?: string };

const MAX_NOTE = 1000;
const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

/** Approve the plan, or send it back to the architect. Sending back needs a reason. */
export async function decideRunAction(projectId: string, runId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const intent = String(formData.get("intent") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  if (intent !== "approve" && intent !== "reject") return { error: "Choose approve or send back.", note };
  if (note.length > MAX_NOTE) return { error: `Keep the note under ${MAX_NOTE} characters.`, note };
  if (intent === "reject" && !note) return { error: "Say what the architect should change before sending the plan back.", note };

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
