import type { ThreadSummary } from "./api/types";

/** `?thread=new` opens an empty chat; any other value is a conversation id. */
export const NEW_THREAD = "new";

/** The `?thread=` query as a conversation id, "new", or undefined when absent or not a plausible id. */
export function parseThreadParam(raw: string | string[] | undefined): string | undefined {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return value && value.length <= 100 && /^[\w-]+$/.test(value) ? value : undefined;
}

export type OpenChat = {
  mode: "new" | "thread" | "latest";
  /** The conversation to mark in the list: none for a new chat. */
  selectedId?: string;
  /** Sent with a message so it continues this conversation; absent means "the latest" (or, in a new chat, newConversation). */
  conversationId?: string;
  /** The `?thread` asked for a conversation the server does not have; the latest is shown instead. */
  notFound: boolean;
};

/** Decides what the page shows from the query, whether the asked-for thread exists, and the list (newest first). */
export function openChat(param: string | undefined, exists: boolean, threads: ThreadSummary[]): OpenChat {
  if (param === NEW_THREAD) return { mode: "new", notFound: false };
  if (param && exists) return { mode: "thread", selectedId: param, conversationId: param, notFound: false };
  return { mode: "latest", selectedId: threads[0]?.id, notFound: !!param };
}

/** The POST body of a message: the base fields plus where it goes. A fresh chat asks for a new conversation; an opened one names it. */
export function withConversation<T extends object>(body: T, target: { fresh: boolean; conversationId?: string }): T & { newConversation?: true; conversationId?: string } {
  if (target.fresh) return { ...body, newConversation: true };
  return target.conversationId ? { ...body, conversationId: target.conversationId } : body;
}
