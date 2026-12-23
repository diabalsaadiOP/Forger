import type { ForgerApi, PreviewState } from "./types";

type PreviewApi = Pick<ForgerApi, "getPreview" | "startPreview" | "stopPreview" | "listLiveEdits" | "startLiveEdit" | "undoLiveEdit">;

const state = new Map<string, PreviewState>();
const stopped = (): PreviewState => ({ status: "stopped", logs: [] });

/** Demo data has no code to run: starting says so instead of pretending. */
const NEEDS_BACKEND = "Live edits need the real backend (FORGER_API_MODE=http) and a project with a local folder.";

export const mockPreviewApi: PreviewApi = {
  async listLiveEdits() {
    return [];
  },
  async startLiveEdit() {
    throw new Error(NEEDS_BACKEND);
  },
  async undoLiveEdit() {
    throw new Error(NEEDS_BACKEND);
  },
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
