import { describe, expect, it } from "vitest";
import { confirmationMatches, parseCreateProject, parseGithubRepo, parseProjectName } from "./project-input";

describe("parseGithubRepo", () => {
  it.each([
    "github.com/acme/app",
    "https://github.com/acme/app",
    "https://github.com/acme/app.git",
    "https://www.github.com/acme/app/",
    "  HTTPS://GitHub.com/acme/app.git  ",
  ])("normalises %j to github.com/acme/app", (raw) => {
    expect(parseGithubRepo(raw)).toEqual({ ok: true, value: "github.com/acme/app" });
  });
  it("keeps dots, dashes and underscores", () => {
    expect(parseGithubRepo("github.com/a-b_c/my.repo-1")).toEqual({ ok: true, value: "github.com/a-b_c/my.repo-1" });
  });
  it.each([
    "",
    "   ",
    "github.com/acme",
    "github.com/acme/app/tree/main",
    "https://gitlab.com/acme/app",
    "https://github.com.evil.com/acme/app",
    "https://evil.github.com/acme/app",
    "http://github.com/acme/app",
    "git@github.com:acme/app.git",
    "ssh://github.com/acme/app",
    "https://user:pw@github.com/acme/app",
    "https://ghp_abc@github.com/acme/app",
    "https://github.com:8443/acme/app",
    "https://github.com/acme/app?x=1",
    "https://github.com/acme/app#frag",
    "https://140.82.112.3/acme/app",
    "https://[::1]/acme/app",
    "https://2130706433/acme/app",
    "https://github.com/acme/%41pp",
    "github.com/acme/ap$p",
    "github.com/acme/..",
    "github.com/../app",
    "github.com/acme/app\nhttps://evil.com",
    "javascript:alert(1)",
    "file:///tmp/x/y",
    `github.com/a/${"b".repeat(300)}`,
  ])("rejects %j", (raw) => {
    expect(parseGithubRepo(raw).ok).toBe(false);
  });
});

describe("parseProjectName", () => {
  it("trims and accepts the allowed characters", () => {
    expect(parseProjectName("  Acme & Sons' App_v1.2-x  ")).toEqual({ ok: true, value: "Acme & Sons' App_v1.2-x" });
    expect(parseProjectName("Café 2").ok).toBe(true);
    expect(parseProjectName("a".repeat(60)).ok).toBe(true);
  });
  it.each(["", "   ", "a".repeat(61), "a/b", "<b>x</b>", "a\nb", "a;b", "a$b", "a%20b"])("rejects %j", (raw) => {
    expect(parseProjectName(raw).ok).toBe(false);
  });
});

describe("confirmationMatches", () => {
  it("needs the exact name", () => {
    expect(confirmationMatches("Billing service", "Billing service")).toBe(true);
    for (const typed of ["", "billing service", "Billing service ", " Billing service", "Billing"]) expect(confirmationMatches(typed, "Billing service")).toBe(false);
    expect(confirmationMatches("", "")).toBe(false);
  });
});

describe("parseCreateProject", () => {
  const ok = { name: "Billing", repoUrl: "https://github.com/acme/billing.git", personaId: "p1" };
  it("returns the normalised input", () => {
    expect(parseCreateProject(ok)).toEqual({ ok: true, value: { name: "Billing", repoUrl: "github.com/acme/billing", personaId: "p1" } });
    expect(parseCreateProject({ ...ok, personaId: "interview" })).toMatchObject({ ok: true, value: { personaId: "interview" } });
  });
  it("reports every failing field at once", () => {
    const r = parseCreateProject({ name: "", repoUrl: "nope", personaId: "" });
    expect(r).toMatchObject({ ok: false, errors: { name: expect.any(String), repoUrl: expect.any(String), } });
    expect(r).not.toMatchObject({ errors: { personaId: expect.anything() } });
  });
  it("refuses the reserved name in any case", () => {
    for (const name of ["new", "New", " NEW "]) expect(parseCreateProject({ ...ok, name })).toMatchObject({ ok: false, errors: { name: expect.stringContaining("reserved") } });
  });
});

describe("parseCreateProject without a GitHub repository", () => {
  it("is valid with no repoUrl and sends none", () => {
    expect(parseCreateProject({ name: "Notes", personaId: "interview" })).toEqual({ ok: true, value: { name: "Notes", personaId: "interview" } });
  });
  it("validates the repository only when it is provided", () => {
    expect(parseCreateProject({ name: "Notes", repoUrl: "", personaId: "interview" })).toMatchObject({ ok: false, errors: { repoUrl: expect.any(String) } });
    expect(parseCreateProject({ name: "Notes", repoUrl: "https://gitlab.com/a/b", personaId: "interview" })).toMatchObject({ ok: false });
    expect(parseCreateProject({ name: "Notes", repoUrl: "github.com/a/b", personaId: "interview" })).toMatchObject({ ok: true, value: { repoUrl: "github.com/a/b" } });
  });
  it("still checks the name", () => {
    expect(parseCreateProject({ name: "", personaId: "interview" })).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
  });
});
