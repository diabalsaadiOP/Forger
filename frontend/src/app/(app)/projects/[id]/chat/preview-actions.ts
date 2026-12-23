"use server";

import { api } from "@/lib/api";
import type { PreviewState } from "@/lib/api/types";

export type PreviewResult = { state?: PreviewState; error?: string };

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");
const run = async (call: () => Promise<PreviewState>): Promise<PreviewResult> => {
  try {
    return { state: await call() };
  } catch (e) {
    return { error: message(e) };
  }
};

export async function previewStateAction(projectId: string): Promise<PreviewResult> {
  return run(() => api.getPreview(projectId));
}
export async function startPreviewAction(projectId: string): Promise<PreviewResult> {
  return run(() => api.startPreview(projectId));
}
export async function stopPreviewAction(projectId: string): Promise<PreviewResult> {
  return run(() => api.stopPreview(projectId));
}
