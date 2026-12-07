import { describe, expect, it } from "vitest";
import { toChatEvent } from "./chat-live";
import { SseParser } from "./sse";

const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

describe("SseParser", () => {
  it("parses several events in one chunk", () => {
    const p = new SseParser();
    const out = p.push(frame("token", { text: "a" }) + frame("token", { text: "b" }));
    expect(out).toEqual([
      { event: "token", data: '{"text":"a"}' },
      { event: "token", data: '{"text":"b"}' },
    ]);
  });

  it("joins an event split at every possible boundary", () => {
    const whole = frame("token", { text: "héllo" }) + frame("done", { id: "x" });
    for (let i = 1; i < whole.length; i++) {
      const p = new SseParser();
      const out = [...p.push(whole.slice(0, i)), ...p.push(whole.slice(i))];
      expect(out.map((f) => f.event)).toEqual(["token", "done"]);
    }
  });

  it("handles CRLF, including a CRLF split between chunks", () => {
    const p = new SseParser();
    const out = [...p.push("event: token\r\ndata: {}\r"), ...p.push("\n\r\n")];
    expect(out).toEqual([{ event: "token", data: "{}" }]);
  });

  it("ignores comments and frames without data", () => {
    const p = new SseParser();
    expect(p.push(": keep-alive\n\nevent: x\n\n")).toEqual([]);
  });
});

describe("toChatEvent", () => {
  it("maps known events", () => {
    expect(toChatEvent({ event: "token", data: '{"text":"hi"}' })).toEqual({ type: "token", text: "hi" });
    expect(toChatEvent({ event: "error", data: '{"message":"boom"}' })).toEqual({ type: "error", message: "boom" });
    expect(toChatEvent({ event: "tool_call", data: '{"name":"n","input":"i","result":"r"}' })?.type).toBe("tool_call");
    expect(toChatEvent({ event: "done", data: '{"id":"1","role":"assistant","text":"t"}' })?.type).toBe("done");
  });
  it("ignores unknown events and malformed JSON", () => {
    expect(toChatEvent({ event: "ping", data: "{}" })).toBeNull();
    expect(toChatEvent({ event: "token", data: "{oops" })).toBeNull();
    expect(toChatEvent({ event: "token", data: '{"text":5}' })).toBeNull();
  });
});
