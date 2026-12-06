import { describe, expect, it } from "vitest";
import { chunkText, streamText } from "./chat-stream";

describe("chunkText", () => {
  it("round-trips text including paragraph breaks", () => {
    const text = "Sessions expire.\n\nOne run  solved it. ";
    expect(chunkText(text).join("")).toBe(text);
    expect(chunkText(text).length).toBeGreaterThan(3);
  });
  it("returns nothing for empty text", () => {
    expect(chunkText("")).toEqual([]);
  });
});

describe("streamText", () => {
  it("yields every chunk in order", async () => {
    let out = "";
    for await (const c of streamText("a b c", 0)) out += c;
    expect(out).toBe("a b c");
  });
});
