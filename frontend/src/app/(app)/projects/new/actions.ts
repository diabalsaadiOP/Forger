"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/lib/api";
import { parseCreateProject, type FieldErrors } from "@/lib/project-input";

export type CreateProjectState = { errors?: FieldErrors; error?: string; values?: { name: string; repoUrl?: string; personaId: string }; projectId?: string };

/** Creates the project; the client then uploads any documents and navigates (the files are sent one by one, not through this action). */
export async function createProjectAction(_prev: CreateProjectState, formData: FormData): Promise<CreateProjectState> {
  const values = { name: String(formData.get("name") ?? ""), repoUrl: formData.has("repoUrl") ? String(formData.get("repoUrl")) : undefined, personaId: String(formData.get("personaId") ?? "") };
  const parsed = parseCreateProject(values);
  if (!parsed.ok) return { errors: parsed.errors, values };
  let id: string;
  try {
    ({ id } = await api.createProject(parsed.value));
  } catch (e) {
    // the backend's own message, e.g. 409 `A project named "x" already exists.`
    const message = e instanceof Error ? e.message : "The project could not be created. Try again.";
    // A name clash (a project, or the local folder of that name) belongs on the name field.
    return /already exists/i.test(message) ? { errors: { name: message }, values } : { error: message, values };
  }
  revalidatePath("/", "layout"); // the sidebar fallback links change
  return { projectId: id }; // the form uploads its documents, then goes to the settings page (a GitHub project gets its repository token there)
}
