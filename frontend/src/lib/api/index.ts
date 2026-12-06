import { httpApi } from "./http";
import { mockApi } from "./mock";
import type { ForgerApi } from "./types";

// Server-side only. Set FORGER_API_MODE=http to use the real backend.
export const api: ForgerApi = process.env.FORGER_API_MODE === "http" ? httpApi : mockApi;
export type * from "./types";
