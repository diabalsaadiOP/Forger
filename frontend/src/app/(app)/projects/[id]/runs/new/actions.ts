"use server";

import { redirect } from "next/navigation";
import { api } from "@/lib/api";
import type { RunRole } from "@/lib/api/types";

export type FormState = { error?: string; request?: string };

const ROLES: RunRole[] = ["architect", "dev", "qa", "review"];
const MAX_REQUEST = 4000;

export async function startRunAction(projectId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const request = String(formData.get("request") ?? "").trim();
  if (!request) return { error: "Describe the feature you want built.", request };
  if (request.length > MAX_REQUEST) return { error: `Keep the request under ${MAX_REQUEST} characters.`, request };

  const personaId = String(formData.get("persona") ?? "");
  const models = Object.fromEntries(ROLES.map((r) => [r, String(formData.get(`model-${r}`) ?? "")])) as Record<RunRole, string>;
  if (!personaId || ROLES.some((r) => !models[r])) return { error: "Pick a persona and a model for every role.", request };

  // shortcut: persona and model ids are not checked against the project's options here, the backend must reject unknown ids
  const { runId } = await api.startRun(projectId, { request, personaId, models });
  redirect(`/projects/${projectId}/runs/${runId}`);
}
