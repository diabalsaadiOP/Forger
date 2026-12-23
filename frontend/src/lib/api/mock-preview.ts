import type { ForgerApi, PreviewState } from "./types";

type PreviewApi = Pick<ForgerApi, "getPreview" | "startPreview" | "stopPreview">;

const state = new Map<string, PreviewState>();
const stopped = (): PreviewState => ({ status: "stopped", logs: [] });

/** Demo data has no code to run: starting says so instead of pretending. */
export const mockPreviewApi: PreviewApi = {
  async getPreview(projectId) {
    return structuredClone(state.get(projectId) ?? stopped());
  },
  async startPreview(projectId) {
    const failed: PreviewState = { status: "failed", error: "The live preview needs the real backend (FORGER_API_MODE=http) and a project with a local folder.", logs: [] };
    state.set(projectId, failed);
    return structuredClone(failed);
  },
  async stopPreview(projectId) {
    state.delete(projectId);
    return stopped();
  },
};
