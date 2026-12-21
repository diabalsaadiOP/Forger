import { describe, expect, it } from "vitest";
import { normalizeSources, parseCitations, safeHref, sanitizeSource } from "./chat-sources";
import { toChatEvent } from "./chat-live";

const src = (over: Record<string, unknown> = {}) => ({ n: 1, kind: "run", id: "r1", title: "Add dark mode", projectName: "Portal", href: "/projects/p1/runs/r1", cited: true, ...over });

describe("safeHref", () => {
  it("accepts internal paths", () => {
    for (const ok of ["/chat?thread=3f2a-9c1d", "/projects/p1/chat?thread=abc_123", "/", "/projects/p1", "/projects/p1/runs/r1", "/projects/client-portal/runs/3f2a-9c", "/projects/a%20b/runs/x.y"]) expect(safeHref(ok)).toBe(ok);
  });
  it("rejects everything else", () => {
    const bad = [
      "javascript:alert(1)",
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/projects/../admin",
      "/projects/./x",
      "projects/p1",
      "/projects/p1?x=1",
      "/projects/p1#frag",
      "/projects/<script>",
      "/projects/p 1",
      "/projects//x",
      "/projects/x/",
      "data:text/html,<b>",
      "",
      " /projects/p1",
      "/projects/%zz",
      "/" + "a".repeat(400),
      42,
      null,
      undefined,
      { toString: () => "/projects/p1" },
    ];
    for (const b of [...bad, "/chat?thread=", "/chat?thread=a&x=1", "/chat?next=https://evil.example", "/chat?thread=a?b", "/?thread=a", "/chat?thread=<script>", "/chat?thread=" + "a".repeat(101), "//evil.example?thread=a"]) expect(safeHref(b), String(b)).toBeUndefined();
  });
});

describe("sanitizeSource", () => {
  it("keeps a well-formed source and drops unknown fields", () => {
    expect(sanitizeSource({ ...src(), extra: "x", onclick: "alert(1)" })).toEqual({
      n: 1,
      kind: "run",
      id: "r1",
      title: "Add dark mode",
      summary: undefined,
      projectId: undefined,
      projectName: "Portal",
      href: "/projects/p1/runs/r1",
      cited: true,
    });
  });
  it("rejects malformed ones", () => {
    for (const bad of [null, "x", 3, {}, src({ n: 0 }), src({ n: 1.5 }), src({ n: "1" }), src({ kind: "evil" }), src({ id: "" }), src({ title: "  " }), src({ title: 5 })]) expect(sanitizeSource(bad)).toBeNull();
  });
  it("bounds text, strips an unsafe href and reads cited strictly", () => {
    const s = sanitizeSource(src({ title: "t".repeat(500), summary: "s".repeat(900), href: "javascript:alert(1)", cited: "yes" }))!;
    expect(s.title).toHaveLength(200);
    expect(s.summary).toHaveLength(400);
    expect(s.href).toBeUndefined();
    expect(s.cited).toBe(false);
  });
});

describe("normalizeSources", () => {
  it("keeps the server order, drops duplicates and malformed items, and turns legacy strings into chips", () => {
    const out = normalizeSources(["src/auth/session.service.ts:42", src({ n: 2, id: "b" }), src({ n: 2, id: "dup" }), { bad: true }, src({ n: 1, id: "a", cited: false }), "  "]);
    expect(out.map((s) => [s.kind, s.n, s.title])).toEqual([
      ["legacy", undefined, "src/auth/session.service.ts:42"],
      ["run", 2, "Add dark mode"],
      ["run", 1, "Add dark mode"],
    ]);
    expect(out[2]!.cited).toBe(false);
    expect(out[0]!.href).toBeUndefined();
  });
  it("is empty for anything that is not a list, and caps the length", () => {
    expect(normalizeSources(undefined)).toEqual([]);
    expect(normalizeSources("x")).toEqual([]);
    expect(normalizeSources(Array.from({ length: 100 }, (_, i) => src({ n: i + 1, id: `r${i}` })))).toHaveLength(40);
  });
});

describe("parseCitations", () => {
  it("turns only markers that exist in the sources into cites", () => {
    expect(parseCitations("Yes [1] and [3], but [9] and [0] and [x] stay.", [1, 3])).toEqual([
      { type: "text", text: "Yes " },
      { type: "cite", n: 1 },
      { type: "text", text: " and " },
      { type: "cite", n: 3 },
      { type: "text", text: ", but [9] and [0] and [x] stay." },
    ]);
  });
  it("handles adjacent markers, the edges, and text with no markers", () => {
    expect(parseCitations("[1][2]", [1, 2])).toEqual([
      { type: "cite", n: 1 },
      { type: "cite", n: 2 },
    ]);
    expect(parseCitations("plain", [1])).toEqual([{ type: "text", text: "plain" }]);
    expect(parseCitations("", [1])).toEqual([]);
    expect(parseCitations("a [1]", [])).toEqual([{ type: "text", text: "a [1]" }]);
  });
  it("never produces markup: HTML stays inside a text segment", () => {
    expect(parseCitations('<img src=x onerror=alert(1)> [1] <b>x</b>', [1])).toEqual([
      { type: "text", text: "<img src=x onerror=alert(1)> " },
      { type: "cite", n: 1 },
      { type: "text", text: " <b>x</b>" },
    ]);
  });
  it("ignores lookalikes", () => {
    expect(parseCitations("[1a] [١] [1234] [ 1 ] [-1] [1.5]", [1, 1234]).every((s) => s.type === "text")).toBe(true);
  });
});

describe("the SSE done payload with structured sources", () => {
  const done = (sources: unknown) => toChatEvent({ event: "done", data: JSON.stringify({ id: "m", role: "assistant", text: "Hi [1] [2]", speaker: "Workspace · Gemini", toolCalls: [], sources }) });

  it("arrives typed, and what the UI renders from it is sanitized", () => {
    const e = done([
      src({ n: 1, href: "javascript:alert(1)", title: "<b>bold</b>" }),
      src({ n: 2, kind: "decision", id: "d", href: "https://evil.example/x", cited: false }),
      src({ n: 3, kind: "project", id: "p", href: "/projects/p", title: "Portal" }),
    ]);
    expect(e?.type).toBe("done");
    if (e?.type !== "done") return;
    const view = normalizeSources(e.message.sources);
    expect(view.map((v) => v.href)).toEqual([undefined, undefined, "/projects/p"]);
    expect(view[0]!.title).toBe("<b>bold</b>"); // kept as text; React escapes it
    expect(view.map((v) => v.cited)).toEqual([true, false, true]);
  });

  it("an old message with plain-string sources still arrives", () => {
    const e = done(["src/a.ts:1"]);
    expect(e?.type === "done" && normalizeSources(e.message.sources)[0]).toMatchObject({ kind: "legacy", title: "src/a.ts:1" });
  });
});

describe("web sources", () => {
  const web = (url: unknown) => sanitizeSource({ n: 1, kind: "web", id: "w1", title: "Page", cited: true, url });
  it("keeps only plain http(s) addresses", () => {
    expect(web("https://example.com/a?b=1")?.url).toBe("https://example.com/a?b=1");
    expect(web("http://example.com")?.url).toBe("http://example.com/");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://x.example", "https://u:p@example.com", "//example.com", "example.com", "https://a b.example", 5, undefined]) expect(web(bad)?.url).toBeUndefined();
  });
  it("a url on a non-web source is dropped, and the view carries the validated one", () => {
    expect(sanitizeSource({ n: 1, kind: "run", id: "r", title: "t", url: "https://example.com", cited: true })?.url).toBeUndefined();
    expect(normalizeSources([{ n: 1, kind: "web", id: "w", title: "Page", url: "https://example.com/", cited: true }])[0]).toMatchObject({ kind: "web", url: "https://example.com/" });
  });
});
