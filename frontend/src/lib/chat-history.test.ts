import { describe, expect, it } from "vitest";
import type { ThreadSummary } from "./api/types";
import { openChat, parseThreadParam, withConversation } from "./chat-history";

const t = (id: string): ThreadSummary => ({ id, title: id, updatedAt: "2026-01-01T00:00:00Z", messageCount: 2, projectId: null });

describe("parseThreadParam", () => {
  it("accepts ids and new, takes the first of a repeated param", () => {
    expect(parseThreadParam("abc-123_X")).toBe("abc-123_X");
    expect(parseThreadParam("new")).toBe("new");
    expect(parseThreadParam(["a", "b"])).toBe("a");
  });
  it("ignores anything else", () => {
    for (const bad of [undefined, "", "  ", "a b", "../x", "a/b", "x".repeat(101), "<script>"]) expect(parseThreadParam(bad)).toBeUndefined();
  });
});

describe("openChat", () => {
  const list = [t("t3"), t("t2")];
  it("no param shows the latest and marks the newest thread", () => {
    expect(openChat(undefined, false, list)).toEqual({ mode: "latest", selectedId: "t3", notFound: false });
    expect(openChat(undefined, false, [])).toEqual({ mode: "latest", selectedId: undefined, notFound: false });
  });
  it("a known thread is opened and named in messages", () => {
    expect(openChat("t2", true, list)).toEqual({ mode: "thread", selectedId: "t2", conversationId: "t2", notFound: false });
  });
  it("an unknown thread falls back to the latest with a note", () => {
    expect(openChat("zzz", false, list)).toEqual({ mode: "latest", selectedId: "t3", notFound: true });
  });
  it("new opens an empty chat with nothing selected", () => {
    expect(openChat("new", false, list)).toEqual({ mode: "new", notFound: false });
  });
});

describe("withConversation", () => {
  const body = { text: "hi" };
  it("a fresh chat starts a new conversation", () => expect(withConversation(body, { fresh: true, conversationId: "x" })).toEqual({ text: "hi", newConversation: true }));
  it("an opened thread is continued by id", () => expect(withConversation(body, { fresh: false, conversationId: "t2" })).toEqual({ text: "hi", conversationId: "t2" }));
  it("otherwise the latest is continued, as before", () => expect(withConversation(body, { fresh: false })).toEqual({ text: "hi" }));
});
