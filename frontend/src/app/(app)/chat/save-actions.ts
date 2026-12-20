"use server";

import { api } from "@/lib/api";
import { saveRequest } from "@/lib/chat-save";

export type SaveResult = { saved?: { projectId: string; projectName: string }; error?: string };

/** Saves one chat answer to a project. Only ever called from the "Save" button. */
export async function saveChatAction(messageId: string, projectId: string): Promise<SaveResult> {
  const req = saveRequest(messageId, projectId);
  if (!req) return { error: "Pick a project first." };
  try {
    const r = await api.saveChatToProject(req.messageId, req.projectId);
    return { saved: { projectId: r.projectId, projectName: r.projectName } };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not save the answer. Try again." };
  }
}
