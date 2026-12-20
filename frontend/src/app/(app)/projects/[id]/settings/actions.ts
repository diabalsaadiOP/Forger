"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { confirmationMatches } from "@/lib/project-input";
import { api } from "@/lib/api";
import type { Scope } from "@/lib/api/types";
import { parsePersona, type PersonaErrors } from "@/lib/persona-input";
import { parseRepoToken } from "@/lib/repo-token";
import { parseGitUrl } from "@/lib/settings";

export type AddSkillState = { error?: string; added?: string; url?: string };

async function projectExists(id: string) {
  return (await api.getProject(id)) !== null;
}

export async function addSkillAction(projectId: string, _prev: AddSkillState, formData: FormData): Promise<AddSkillState> {
  const raw = String(formData.get("gitUrl") ?? "");
  const parsed = parseGitUrl(raw);
  if (!parsed.ok) return { error: parsed.error, url: raw };
  const scope = String(formData.get("scope") ?? "");
  if (scope !== "project" && scope !== "team") return { error: "Pick a scope.", url: raw };
  // shortcut: team scope is open to any member here, the backend must restrict it to Owners (mvp-plan, Workspaces and scopes)
  if (!(await projectExists(projectId))) return { error: "This project no longer exists.", url: raw };
  try {
    const row = await api.addSkill(projectId, { gitUrl: parsed.url, scope: scope as Scope });
    revalidatePath(`/projects/${projectId}/settings`);
    return { added: row.name };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not add the skill.", url: raw };
  }
}

export type PersonaState = { error?: string; errors?: PersonaErrors; values?: { name: string; summary: string }; done?: string };

const personaValues = (formData: FormData) => ({ name: String(formData.get("name") ?? ""), summary: String(formData.get("summary") ?? "") });

export async function addPersonaAction(projectId: string, _prev: PersonaState, formData: FormData): Promise<PersonaState> {
  const values = personaValues(formData);
  const parsed = parsePersona(values);
  if (!parsed.ok) return { errors: parsed.errors, values };
  const scope = String(formData.get("scope") ?? "");
  if (scope !== "project" && scope !== "team") return { error: "Pick a scope.", values };
  // shortcut: team scope is open to any member here, the backend must restrict it to Owners (mvp-plan, Workspaces and scopes)
  try {
    await api.addPersona(projectId, { ...parsed.value, scope });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not add the persona.", values };
  }
  revalidatePath(`/projects/${projectId}/settings`);
  return { done: parsed.value.name };
}

export async function updatePersonaAction(projectId: string, personaId: string, _prev: PersonaState, formData: FormData): Promise<PersonaState> {
  const values = personaValues(formData);
  const parsed = parsePersona(values);
  if (!parsed.ok) return { errors: parsed.errors, values };
  try {
    await api.updatePersona(projectId, personaId, parsed.value);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not save the persona.", values };
  }
  revalidatePath(`/projects/${projectId}/settings`);
  return { done: parsed.value.name };
}

/** Returns the error instead of throwing: a thrown error in a client transition would replace the whole page. */
export async function removePersonaAction(projectId: string, personaId: string): Promise<{ error?: string }> {
  try {
    await api.removePersona(projectId, personaId);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not remove the persona." };
  }
  revalidatePath("/", "layout"); // a project's persona label can change
  return {};
}

export type RepoTokenState = { error?: string };

// The token goes from the form to the API and nowhere else: it is never returned, logged or put in an error.
export async function saveRepoTokenAction(projectId: string, _prev: RepoTokenState, formData: FormData): Promise<RepoTokenState> {
  const parsed = parseRepoToken(String(formData.get("token") ?? ""));
  if (!parsed.ok) return { error: parsed.error };
  if (!(await projectExists(projectId))) return { error: "This project no longer exists." };
  try {
    await api.setRepoToken(projectId, parsed.token);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not save the token." };
  }
  revalidatePath(`/projects/${projectId}/settings`);
  return {};
}

export async function clearRepoTokenAction(projectId: string): Promise<RepoTokenState> {
  if (!(await projectExists(projectId))) return { error: "This project no longer exists." };
  try {
    await api.clearRepoToken(projectId);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not remove the token." };
  }
  revalidatePath(`/projects/${projectId}/settings`);
  return {};
}

export type DeleteProjectState = { error?: string };

// The name is checked here too: the disabled button is a convenience, the server action is the boundary.
export async function deleteProjectAction(projectId: string, _prev: DeleteProjectState, formData: FormData): Promise<DeleteProjectState> {
  const project = await api.getProject(projectId);
  if (!project) redirect("/projects"); // already gone
  if (!confirmationMatches(String(formData.get("confirm") ?? ""), project.name)) return { error: "Type the project name exactly to confirm." };
  try {
    await api.deleteProject(projectId);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not delete the project." };
  }
  revalidatePath("/", "layout"); // the sidebar fallback links change
  redirect("/projects"); // outside the try: redirect works by throwing
}

/** Returns the error instead of throwing: a thrown error in a client transition would replace the whole page. */
export async function setSkillEnabledAction(projectId: string, skillId: string, enabled: boolean): Promise<{ error?: string }> {
  if (typeof enabled !== "boolean" || !(await projectExists(projectId))) return { error: "Invalid request." };
  try {
    await api.setSkillEnabled(projectId, skillId, enabled);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not update the skill." };
  }
  revalidatePath(`/projects/${projectId}/settings`);
  return {};
}
