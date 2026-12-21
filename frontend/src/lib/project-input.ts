import { INTERVIEW_PERSONA } from "./persona-input";
// Same rules as the backend (backend/src/projects/projects.schemas.ts and parseGithubRepo in backend/src/sandbox/repo-url.ts).
// The backend stays the trust boundary; this only gives the answer before the round trip.
export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const NAME = /^[\p{L}\p{N} _.&'-]+$/u;
const PART = /^[A-Za-z0-9_.-]+$/;

export function parseProjectName(raw: string): Parsed<string> {
  const name = raw.trim();
  if (!name) return { ok: false, error: "Enter a project name." };
  if (name.length > 60) return { ok: false, error: "A project name is at most 60 characters." };
  if (!NAME.test(name)) return { ok: false, error: `A project name may use letters, digits, spaces and - _ . & ' only.` };
  return { ok: true, value: name };
}

/** `github.com/owner/repo`, `https://github.com/owner/repo` or `…/repo.git` (also www.): returns the stored form `github.com/owner/repo`. */
export function parseGithubRepo(raw: string): Parsed<string> {
  const text = raw.trim();
  if (!text) return { ok: false, error: "Enter the repository." };
  if (text.length > 300) return { ok: false, error: "The repository is at most 300 characters." };
  if (/[\s\0]/.test(text)) return { ok: false, error: "Repository URL is not valid." };
  let u: URL;
  try {
    u = new URL(text.includes("://") ? text : `https://${text}`);
  } catch {
    return { ok: false, error: "Repository URL is not valid." };
  }
  if (u.protocol !== "https:") return { ok: false, error: "Repository URL must use https." };
  if (u.username || u.password) return { ok: false, error: "Repository URL must not contain credentials." };
  if (u.port) return { ok: false, error: "Repository URL must not set a port." };
  const host = u.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") return { ok: false, error: "Only github.com repositories are supported." };
  if (u.search || u.hash) return { ok: false, error: "Repository URL must point at a repository." };
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length !== 2) return { ok: false, error: "Repository URL must be github.com/owner/repo." };
  const owner = parts[0]!;
  const repo = parts[1]!.replace(/\.git$/, "");
  if (!PART.test(owner) || !PART.test(repo) || /^\.+$/.test(owner) || /^\.+$/.test(repo)) return { ok: false, error: 'Owner and repository may use letters, digits, "-", "_" and ".".' };
  return { ok: true, value: `github.com/${owner}/${repo}` };
}

/** Delete confirmation: the typed text must be the project's exact name (no trimming, no case folding). */
export const confirmationMatches = (typed: string, name: string) => name.length > 0 && typed === name;

export type ProjectInput = { name: string; repoUrl?: string; personaId: string }; // no repoUrl: the server creates a local git folder // "interview" or a stored persona; never empty
export type FieldErrors = { name?: string; repoUrl?: string; documents?: string };

/** Validates the whole form; every failing field gets its message so they can all be shown inline. */
/** `repoUrl` undefined means "no GitHub repository" (the box is unchecked): nothing to validate. A string, even an empty one, is validated. */
export function parseCreateProject(raw: { name: string; repoUrl?: string; personaId: string }): { ok: true; value: ProjectInput } | { ok: false; errors: FieldErrors } {
  const name = parseProjectName(raw.name);
  const repo = raw.repoUrl === undefined ? undefined : parseGithubRepo(raw.repoUrl);
  const personaId = raw.personaId.trim() || INTERVIEW_PERSONA;
  const errors: FieldErrors = {};
  if (!name.ok) errors.name = name.error;
  else if (name.value.toLowerCase() === "new") errors.name = '"new" is reserved. Choose another project name.';
  if (repo && !repo.ok) errors.repoUrl = repo.error;
  if (name.ok && !errors.name && !errors.repoUrl) return { ok: true, value: { name: name.value, ...(repo?.ok ? { repoUrl: repo.value } : {}), personaId } };
  return { ok: false, errors };
}
