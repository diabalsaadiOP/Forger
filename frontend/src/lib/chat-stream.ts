import type { ToolCall } from "./api/types";

// shortcut: canned reply and timer-driven stream stand in for POST /projects/:id/chat (SSE), swap in fetch + ReadableStream when the backend lands (M2)
export const cannedReply: { toolCalls: ToolCall[]; text: string; sources: string[] } = {
  toolCalls: [
    { name: "code_context", input: "SessionService.create", result: "src/auth/session.service.ts:42, 2 callers" },
    { name: "graph_search", input: "idle timeout session", result: "HR app run 97, ADR-019" },
    { name: "load_skill", input: "nestjs-auth", result: "loaded" },
  ],
  text: "Sessions expire after a fixed 8 hours, set in `SessionService.create`. There is no idle timeout: activity doesn't extend or end a session.\n\nOne accepted run in another project solved this. HR app, run 97, added a 30-minute idle timeout with a sliding refresh (decision ADR-019). Its guard and config would carry over with two changes.",
  sources: ["src/auth/session.service.ts:42", "HR app ADR-019"],
};

/** Split text into word-sized tokens that keep their trailing whitespace, so joining them restores the text. */
export function chunkText(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

export const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Yields the text token by token with a short delay, like a streamed model reply. */
export async function* streamText(text: string, delayMs = 35): AsyncGenerator<string> {
  for (const chunk of chunkText(text)) {
    await pause(delayMs);
    yield chunk;
  }
}
