"use server";

import { redirect } from "next/navigation";
import { api } from "@/lib/api";
import { parseStartRun } from "@/lib/run-input";

export type FormState = { error?: string; request?: string };

export async function startRunAction(projectId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseStartRun(formData);
  if (!parsed.ok) return { error: parsed.error, request: parsed.request };

  // shortcut: persona and model ids are not checked against the project's options here, the backend rejects unknown ids
  let runId: string;
  try {
    ({ runId } = await api.startRun(projectId, { request: parsed.request, personaId: parsed.personaId, models: parsed.models }));
  } catch (e) {
    // A 400 (model not connected) or 503 (AI not configured) carries a readable message: show it and keep the typed request.
    return { error: e instanceof Error ? e.message : "The run could not be started. Try again.", request: parsed.request };
  }
  redirect(`/projects/${projectId}/runs/${runId}`); // outside the try: redirect works by throwing
}
