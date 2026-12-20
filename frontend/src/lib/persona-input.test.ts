import { describe, expect, it } from "vitest";
import { parseCreateProject } from "./project-input";
import { INTERVIEW_PERSONA, MAX_PERSONA_NAME, MAX_PERSONA_SUMMARY, parsePersona, personaLabel } from "./persona-input";

describe("parsePersona", () => {
  it("trims and accepts the limits", () => {
    expect(parsePersona({ name: "  Plain  ", summary: " Short sentences. " })).toEqual({ ok: true, value: { name: "Plain", summary: "Short sentences." } });
    expect(parsePersona({ name: "n".repeat(MAX_PERSONA_NAME), summary: "s".repeat(MAX_PERSONA_SUMMARY) }).ok).toBe(true);
  });
  it("reports each failing field", () => {
    expect(parsePersona({ name: " ", summary: "" })).toMatchObject({ ok: false, errors: { name: expect.any(String), summary: expect.any(String) } });
    expect(parsePersona({ name: "n".repeat(MAX_PERSONA_NAME + 1), summary: "ok" })).toMatchObject({ ok: false, errors: { name: expect.stringContaining("60") } });
    expect(parsePersona({ name: "ok", summary: "s".repeat(MAX_PERSONA_SUMMARY + 1) })).toMatchObject({ ok: false, errors: { summary: expect.stringContaining("1500") } });
  });
});

describe("personaLabel", () => {
  it("shows a project without a persona plainly", () => {
    expect(personaLabel({ id: "", name: "Not set yet" })).toBe("No persona yet");
    expect(personaLabel({ name: "No persona yet" })).toBe("No persona yet");
    expect(personaLabel({ id: "p1", name: "Fintech API" })).toBe("Fintech API");
    expect(personaLabel({ name: "Fintech API" })).toBe("Fintech API");
    expect(personaLabel({ name: "Interview-based" })).toBe("Interview-based");
  });
});

describe("a project without a persona", () => {
  it("is valid and never sends an empty personaId: it falls back to interview-based", () => {
    expect(parseCreateProject({ name: "Billing", repoUrl: "github.com/acme/billing", personaId: "" })).toEqual({ ok: true, value: { name: "Billing", repoUrl: "github.com/acme/billing", personaId: INTERVIEW_PERSONA } });
  });
});
