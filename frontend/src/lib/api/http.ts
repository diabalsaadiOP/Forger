import type { ForgerApi } from "./types";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

// shortcut: no session cookie forwarded yet, add it with auth in M1
async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}/api${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`GET ${path} failed: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

/** Like `get`, but a 404 means "no such thing" and returns null. */
async function getOrNull<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API_URL}/api${path}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${path} failed: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

/** The backend's own message ("A team skill named x already exists.") when it sent one, else a generic status line. */
async function failure(res: Response, what: string): Promise<Error> {
  try {
    const body = (await res.json()) as { message?: string | string[] };
    const message = Array.isArray(body.message) ? body.message.join(" ") : body.message;
    if (message) return new Error(message);
  } catch {
    // not JSON: fall through
  }
  return new Error(`${what} failed: HTTP ${res.status}`);
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_URL}/api${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw await failure(res, `POST ${path}`);
  return res.json() as Promise<T>;
}

async function put<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_URL}/api${path}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw await failure(res, `PUT ${path}`);
  return res.json() as Promise<T>;
}

async function del<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}/api${path}`, { method: "DELETE" });
  if (!res.ok) throw await failure(res, `DELETE ${path}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

// Paths follow docs/mvp-plan.md and are served by the NestJS backend (backend/src).
export const httpApi: ForgerApi = {
  getSession: () => get("/auth/session"),
  listProjects: () => get("/projects"),
  getProject: (projectId) => getOrNull(`/projects/${encodeURIComponent(projectId)}`),
  createProject: (input) => post("/projects", input),
  deleteProject: (projectId) => del(`/projects/${encodeURIComponent(projectId)}`),
  listPersonas: () => get("/personas"),
  listRecentRuns: () => get("/runs?recent=true"),
  getRunSetup: (projectId) => getOrNull(`/projects/${encodeURIComponent(projectId)}/run-setup`),
  startRun: (projectId, input) => post(`/projects/${encodeURIComponent(projectId)}/runs`, input),
  getRun: (runId) => getOrNull(`/runs/${encodeURIComponent(runId)}`),
  approveRun: (runId, note) => post(`/runs/${encodeURIComponent(runId)}/approve`, { note }),
  rejectRun: (runId, reason) => post(`/runs/${encodeURIComponent(runId)}/reject`, { reason }),
  cancelRun: (runId) => post(`/runs/${encodeURIComponent(runId)}/cancel`, {}),
  getChat: (projectId) => getOrNull(`/projects/${encodeURIComponent(projectId)}/chat`),
  getWorkspaceChat: () => get("/chat"),
  listChatThreads: () => get("/chat/threads"),
  getWorkspaceChatThread: (conversationId) => getOrNull(`/chat/threads/${encodeURIComponent(conversationId)}`),
  listProjectChatThreads: (projectId) => get(`/projects/${encodeURIComponent(projectId)}/chat/threads`),
  getChatThreadById: (projectId, conversationId) => getOrNull(`/projects/${encodeURIComponent(projectId)}/chat/threads/${encodeURIComponent(conversationId)}`),
  listSettings: (projectId, tab) => get(`/projects/${encodeURIComponent(projectId)}/settings/${tab}`),
  addSkill: (projectId, input) => post(`/projects/${encodeURIComponent(projectId)}/skills`, input),
  addPersona: (projectId, input) => post(`/projects/${encodeURIComponent(projectId)}/personas`, input),
  updatePersona: (projectId, personaId, input) => put(`/projects/${encodeURIComponent(projectId)}/personas/${encodeURIComponent(personaId)}`, input),
  removePersona: (projectId, personaId) => del(`/projects/${encodeURIComponent(projectId)}/personas/${encodeURIComponent(personaId)}`),
  setSkillEnabled: (projectId, skillId, enabled) => post(`/projects/${encodeURIComponent(projectId)}/skills/${encodeURIComponent(skillId)}`, { enabled }),
  setRepoToken: (projectId, token) => put(`/projects/${encodeURIComponent(projectId)}/repo-token`, { token }),
  clearRepoToken: (projectId) => del(`/projects/${encodeURIComponent(projectId)}/repo-token`),
  getProjectUsage: (projectId) => getOrNull(`/projects/${encodeURIComponent(projectId)}/usage`),
  getRunUsage: (runId) => get(`/runs/${encodeURIComponent(runId)}/usage`),
  listDocuments: (projectId) => get(`/projects/${encodeURIComponent(projectId)}/documents`),
  getDocument: (projectId, docId) => getOrNull(`/projects/${encodeURIComponent(projectId)}/documents/${docId}`),
  uploadDocument: (projectId, input) => post(`/projects/${encodeURIComponent(projectId)}/documents`, input),
  deleteDocument: (projectId, docId) => del(`/projects/${encodeURIComponent(projectId)}/documents/${docId}`),
  answerRun: (runId, answers, done) => post(`/runs/${encodeURIComponent(runId)}/answers`, { answers, ...(done ? { done: true } : {}) }),
  resumeRun: (runId) => post(`/runs/${encodeURIComponent(runId)}/resume`, {}),
  listLiveEdits: async (projectId) => (await get<{ jobs: import("./types").LiveJob[] }>(`/projects/${encodeURIComponent(projectId)}/live-edit`)).jobs,
  startLiveEdit: (projectId, message, modelId) => post(`/projects/${encodeURIComponent(projectId)}/live-edit`, { message, ...(modelId ? { modelId } : {}) }),
  undoLiveEdit: (projectId, editId) => post(`/projects/${encodeURIComponent(projectId)}/live-edit/${encodeURIComponent(editId)}/undo`, {}),
  getPreview: (projectId) => get(`/projects/${encodeURIComponent(projectId)}/preview`),
  startPreview: (projectId) => post(`/projects/${encodeURIComponent(projectId)}/preview/start`, {}),
  stopPreview: (projectId) => post(`/projects/${encodeURIComponent(projectId)}/preview/stop`, {}),
  setRunStageModel: (runId, stage, model) => put(`/runs/${encodeURIComponent(runId)}/stage-models/${encodeURIComponent(stage)}`, { model }),
  saveChatToProject: (messageId, projectId) => post(`/chat/messages/${encodeURIComponent(messageId)}/save`, { projectId }),
};
