"use server";

import { api } from "@/lib/api";
import type { LiveJob } from "@/lib/api/types";

export type LiveEditResult = { jobs?: LiveJob[]; error?: string };

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

export async function liveEditsAction(projectId: string): Promise<LiveEditResult> {
  try {
    return { jobs: await api.listLiveEdits(projectId) };
  } catch (e) {
    return { error: message(e) };
  }
}

export async function startLiveEditAction(projectId: string, text: string, modelId?: string): Promise<LiveEditResult> {
  const clean = text.trim();
  if (!clean) return { error: "Say what to change." };
  try {
    await api.startLiveEdit(projectId, clean, modelId);
    return { jobs: await api.listLiveEdits(projectId) };
  } catch (e) {
    return { error: message(e) };
  }
}

export async function undoLiveEditAction(projectId: string, editId: string): Promise<LiveEditResult> {
  try {
    await api.undoLiveEdit(projectId, editId);
    return { jobs: await api.listLiveEdits(projectId) };
  } catch (e) {
    return { error: message(e) };
  }
}
