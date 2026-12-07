import type { ChatMessage, ToolCall } from "./api/types";
import { SseParser } from "./sse";

export type ChatEvent =
  | { type: "tool_call"; call: ToolCall }
  | { type: "token"; text: string }
  | { type: "done"; message: ChatMessage }
  | { type: "error"; message: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Maps one SSE frame to a typed event. Unknown events and malformed payloads yield null (the stream carries on). */
export function toChatEvent(frame: { event: string; data: string }): ChatEvent | null {
  let data: unknown;
  try {
    data = JSON.parse(frame.data);
  } catch {
    return null;
  }
  if (!isObject(data)) return null;
  switch (frame.event) {
    case "token":
      return typeof data.text === "string" ? { type: "token", text: data.text } : null;
    case "tool_call":
      return typeof data.name === "string" ? { type: "tool_call", call: data as unknown as ToolCall } : null;
    case "done":
      return typeof data.text === "string" ? { type: "done", message: data as unknown as ChatMessage } : null;
    case "error":
      return { type: "error", message: typeof data.message === "string" ? data.message : "The reply failed. Try again." };
    default:
      return null;
  }
}

/** Decodes a response body into chat events. Ends when the body ends. */
export async function* readChatEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const frame of parser.push(decoder.decode(value, { stream: true }))) {
        const event = toChatEvent(frame);
        if (event) yield event;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/** A failure before the stream opened (400, 404, 503, or the network): safe to show the user as is. */
export class ChatRequestError extends Error {}

/** Sends one message and streams the reply: a project chat when `projectId` is given, else the workspace chat (`/api/chat`). */
export async function* streamChat(opts: { apiUrl: string; projectId?: string; body: object; signal: AbortSignal }): AsyncGenerator<ChatEvent> {
  let res: Response;
  try {
    const path = opts.projectId ? `/projects/${encodeURIComponent(opts.projectId)}/chat` : "/chat";
    res = await fetch(`${opts.apiUrl}/api${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (e) {
    if (opts.signal.aborted) throw e;
    throw new ChatRequestError("Could not reach the server. Check your connection and try again.");
  }
  if (!res.ok || !res.body) {
    let message = `The message could not be sent (HTTP ${res.status}).`;
    try {
      const j = (await res.json()) as { message?: string | string[] };
      const m = Array.isArray(j.message) ? j.message.join(" ") : j.message;
      if (m) message = m;
    } catch {
      // not JSON: keep the generic line
    }
    throw new ChatRequestError(message);
  }
  yield* readChatEvents(res.body);
}
