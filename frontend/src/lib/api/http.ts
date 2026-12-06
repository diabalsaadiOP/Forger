import type { ForgerApi } from "./types";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

// shortcut: no session cookie forwarded yet, add it with auth in M1
async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}/api${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`GET ${path} failed: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

// Paths follow docs/mvp-plan.md; the backend does not serve them yet.
export const httpApi: ForgerApi = {
  getSession: () => get("/auth/session"),
  listProjects: () => get("/projects"),
  listRecentRuns: () => get("/runs?recent=true"),
};
