"use server";

import { redirect } from "next/navigation";
import { api } from "@/lib/api";
import { parseStartRun } from "@/lib/run-input";

export type FormState = { error?: string; request?: string };

export async function startRunAction(projectId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseStartRun(formData);
  if (!parsed.ok) return { error: parsed.error, request: parsed.request };

  // shortcut: persona and model ids are not checked against the project's options here, the backend rejects unknown ids
  const { runId } = await api.startRun(projectId, { request: parsed.request, personaId: parsed.personaId, models: parsed.models });
  redirect(`/projects/${projectId}/runs/${runId}`);
}
