"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/lib/api";
import type { Scope } from "@/lib/api/types";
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
