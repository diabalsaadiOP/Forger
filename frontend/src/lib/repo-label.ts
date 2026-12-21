import type { Project } from "./api/types";

/** A project with no GitHub repository keeps its code in a local git folder; the API marks it `repoUrl: "local:<id>"` and gives `localPath`. */
export const isLocalProject = (p: Pick<Project, "repoUrl">) => p.repoUrl.startsWith("local:");

export type RepoLabel = { kind: "github" | "local"; label: string; text: string };

/** What to show where a project's repository goes: "GitHub" and the address, or "Local folder" and the folder path (never `local:<id>`). */
export function repoLabel(p: Pick<Project, "repoUrl" | "localPath">): RepoLabel {
  return isLocalProject(p) ? { kind: "local", label: "Local folder", text: p.localPath ?? "" } : { kind: "github", label: "GitHub", text: p.repoUrl };
}

/** Shortens long text in the middle ("/home/me/…/forger-projects/app"), keeping both ends; short text is returned as is. */
export function truncateMiddle(text: string, max: number): string {
  if (text.length <= max || max < 5) return text;
  const keep = max - 1;
  const head = Math.ceil(keep / 2);
  return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`;
}

/** What the Projects search matches: name, address, and the local folder. */
export const searchableText = (p: Pick<Project, "name" | "repoUrl" | "localPath">) => `${p.name} ${p.repoUrl} ${p.localPath ?? ""}`.toLowerCase();
