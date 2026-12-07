import type { ChatSource, ToolCall } from "./api/types";

// shortcut: canned reply and timer-driven stream stand in for POST /projects/:id/chat (SSE), swap in fetch + ReadableStream when the backend lands (M2)
export const cannedReply: { toolCalls: ToolCall[]; text: string; sources: ChatSource[] } = {
  toolCalls: [
    { name: "code_context", input: "SessionService.create", result: "src/auth/session.service.ts:42, 2 callers" },
    { name: "graph_search", input: "idle timeout session", result: "HR app run 97, ADR-019" },
    { name: "load_skill", input: "nestjs-auth", result: "loaded" },
  ],
  text: "Sessions expire after a fixed 8 hours, set in `SessionService.create`. There is no idle timeout: activity doesn't extend or end a session.\n\nOne accepted run in another project solved this. HR app, run 97, added a 30-minute idle timeout with a sliding refresh (decision ADR-019) [1]. Its guard and config would carry over with two changes.",
  sources: [
    { n: 1, kind: "decision", id: "adr-019", title: "ADR-019 idle timeout", summary: "Sessions get a 30-minute sliding idle timeout.", projectId: "hr-app", projectName: "HR app", href: "/projects/hr-app/runs/97", cited: true },
    { n: 2, kind: "project", id: "hr-app", title: "HR app", projectId: "hr-app", projectName: "HR app", href: "/projects/hr-app", cited: false },
  ],
};

/** The seeded history keeps the old shape: plain-string sources and no markers in the text. */
export const legacyReply = { toolCalls: cannedReply.toolCalls, text: cannedReply.text.replace(" [1]", ""), sources: ["src/auth/session.service.ts:42", "HR app ADR-019"] };

/** Mock answer of the workspace chat: graph results with a link, a project, and one source that was consulted but not cited. */
export const workspaceReply: { toolCalls: ToolCall[]; text: string; sources: ChatSource[] } = {
  toolCalls: [
    { name: "graph_search", input: "idle timeout", result: "3 results: ADR-019 idle timeout; Add idle timeout; Session notes" },
    { name: "list_projects", input: "", result: "3 results: Client portal; Billing service; Forger" },
  ],
  text: "Yes. The HR app added a 30-minute sliding idle timeout in run 97 [2], and the decision behind it is ADR-019 [1].\n\nForger's knowledge graph has nothing on mobile sessions yet. In general, mobile apps often use longer-lived refresh tokens; that part is general knowledge, not from Forger.",
  sources: [
    { n: 1, kind: "decision", id: "adr-019", title: "ADR-019 idle timeout", summary: "Sessions get a 30-minute sliding idle timeout.", projectId: "hr-app", projectName: "HR app", href: "/projects/hr-app/runs/97", cited: true },
    { n: 2, kind: "run", id: "97", title: "Add idle timeout to the HR app", summary: "Sliding refresh guard and config.", projectId: "hr-app", projectName: "HR app", href: "/projects/hr-app/runs/97", cited: true },
    { n: 3, kind: "artifact", id: "notes-1", title: "Session notes", summary: "Notes without a known run.", projectName: "Client portal", cited: false },
  ],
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
