"use server";

import { recordMockTurn } from "@/lib/api/mock-chat";

/** Mock mode only: the real backend saves a conversation itself when a reply completes. */
export async function recordMockTurnAction(projectId: string | null, target: string | undefined, question: string, answer: string): Promise<void> {
  if (process.env.FORGER_API_MODE === "http") return;
  recordMockTurn(projectId, target, question.slice(0, 4000), answer);
}
