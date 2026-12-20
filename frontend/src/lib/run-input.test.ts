import { describe, expect, it } from "vitest";
import { MAX_NOTE, MAX_REQUEST, parseDecision, parseStartRun } from "./run-input";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const good = { request: "  Add dark mode  ", persona: "enterprise-saas", "model-architect": "a", "model-dev": "b", "model-qa": "c", "model-review": "d" };

describe("parseStartRun", () => {
  it("trims the request and returns the chosen persona and models", () => {
    expect(parseStartRun(form(good))).toEqual({ ok: true, request: "Add dark mode", personaId: "enterprise-saas", models: { architect: "a", dev: "b", qa: "c", review: "d" } });
  });
  it.each([
    ["empty", { ...good, request: "" }],
    ["whitespace only", { ...good, request: "   \n " }],
  ])("rejects an %s request", (_n, fields) => {
    const r = parseStartRun(form(fields));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Describe the feature/);
  });
  it("rejects a request over the limit but keeps the text", () => {
    const r = parseStartRun(form({ ...good, request: "x".repeat(MAX_REQUEST + 1) }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.request).toHaveLength(MAX_REQUEST + 1);
  });
  it("rejects a missing role model", () => {
    const r = parseStartRun(form({ ...good, "model-qa": "" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/model for every role/);
  });
  it("sends the interview-based choice as personaId interview", () => {
    expect(parseStartRun(form({ ...good, persona: "interview" }))).toMatchObject({ ok: true, personaId: "interview" });
  });
  it("starts without a persona when none is chosen", () => {
    const r = parseStartRun(form({ ...good, persona: "" }));
    expect(r).toEqual({ ok: true, request: "Add dark mode", models: { architect: "a", dev: "b", qa: "c", review: "d" } });
  });
});

describe("parseDecision", () => {
  it("approves with or without a note", () => {
    expect(parseDecision(form({ intent: "approve" }))).toEqual({ ok: true, intent: "approve", note: "" });
    expect(parseDecision(form({ intent: "approve", note: " keep it reversible " }))).toEqual({ ok: true, intent: "approve", note: "keep it reversible" });
  });
  it("sending back needs a reason", () => {
    expect(parseDecision(form({ intent: "reject", note: "  " })).ok).toBe(false);
    expect(parseDecision(form({ intent: "reject", note: "Cover SSO admins" }))).toEqual({ ok: true, intent: "reject", note: "Cover SSO admins" });
  });
  it("rejects an unknown intent and an over-long note", () => {
    expect(parseDecision(form({ intent: "merge" })).ok).toBe(false);
    expect(parseDecision(form({ intent: "approve", note: "x".repeat(MAX_NOTE + 1) })).ok).toBe(false);
  });
});
