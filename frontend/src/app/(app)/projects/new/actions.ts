"use server";

import { redirect } from "next/navigation";
import { api } from "@/lib/api";
import { parseCreateProject, type FieldErrors } from "@/lib/project-input";

export type CreateProjectState = { errors?: FieldErrors; error?: string; values?: { name: string; repoUrl: string; personaId: string } };

export async function createProjectAction(_prev: CreateProjectState, formData: FormData): Promise<CreateProjectState> {
  const values = { name: String(formData.get("name") ?? ""), repoUrl: String(formData.get("repoUrl") ?? ""), personaId: String(formData.get("personaId") ?? "") };
  const parsed = parseCreateProject(values);
  if (!parsed.ok) return { errors: parsed.errors, values };
  let id: string;
  try {
    ({ id } = await api.createProject(parsed.value));
  } catch (e) {
    // the backend's own message, e.g. 409 `A project named "x" already exists.`
    return { error: e instanceof Error ? e.message : "The project could not be created. Try again.", values };
  }
  redirect(`/projects/${id}/settings`); // outside the try: redirect works by throwing; the user sets the repository token there
}
