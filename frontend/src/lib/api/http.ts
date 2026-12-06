import type { ForgerApi } from "./types";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

// shortcut: no session cookie forwarded yet, add it with auth in M1
async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}/api${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`GET ${path} failed: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_URL}/api${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`POST ${path} failed: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

// Paths follow docs/mvp-plan.md; the backend does not serve them yet.
export const httpApi: ForgerApi = {
  getSession: () => get("/auth/session"),
  listProjects: () => get("/projects"),
  listRecentRuns: () => get("/runs?recent=true"),
  async getRunSetup(projectId) {
    const res = await fetch(`${API_URL}/api/projects/${encodeURIComponent(projectId)}/run-setup`, { cache: "no-store" });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET run-setup failed: HTTP ${res.status}`);
    return res.json();
  },
  startRun: (projectId, input) => post(`/projects/${encodeURIComponent(projectId)}/runs`, input),
  async getRun(runId) {
    const res = await fetch(`${API_URL}/api/runs/${encodeURIComponent(runId)}`, { cache: "no-store" });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET run failed: HTTP ${res.status}`);
    return res.json();
  },
  approveRun: (runId, note) => post(`/runs/${encodeURIComponent(runId)}/approve`, { note }),
  rejectRun: (runId, reason) => post(`/runs/${encodeURIComponent(runId)}/reject`, { reason }),
  cancelRun: (runId) => post(`/runs/${encodeURIComponent(runId)}/cancel`, {}),
  async getChat(projectId) {
    const res = await fetch(`${API_URL}/api/projects/${encodeURIComponent(projectId)}/chat`, { cache: "no-store" });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET chat failed: HTTP ${res.status}`);
    return res.json();
  },
  listSettings: (projectId, tab) => get(`/projects/${encodeURIComponent(projectId)}/settings/${tab}`),
  addSkill: (projectId, input) => post(`/projects/${encodeURIComponent(projectId)}/skills`, input),
  setSkillEnabled: (projectId, skillId, enabled) => post(`/projects/${encodeURIComponent(projectId)}/skills/${encodeURIComponent(skillId)}`, { enabled }),
};
