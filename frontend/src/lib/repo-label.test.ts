import { describe, expect, it } from "vitest";
import { isLocalProject, repoLabel, searchableText, truncateMiddle } from "./repo-label";

describe("repoLabel", () => {
  it("a local project shows its folder, never local:<id>", () => {
    expect(repoLabel({ repoUrl: "local:notes", localPath: "/home/me/forger-projects/notes" })).toEqual({ kind: "local", label: "Local folder", text: "/home/me/forger-projects/notes" });
    expect(repoLabel({ repoUrl: "local:notes" })).toEqual({ kind: "local", label: "Local folder", text: "" });
    expect(isLocalProject({ repoUrl: "local:notes" })).toBe(true);
  });
  it("a GitHub project shows its address as before", () => {
    expect(repoLabel({ repoUrl: "github.com/acme/app" })).toEqual({ kind: "github", label: "GitHub", text: "github.com/acme/app" });
    expect(isLocalProject({ repoUrl: "github.com/acme/local:x" })).toBe(false);
  });
});

describe("truncateMiddle", () => {
  it("keeps both ends of a long path", () => {
    const out = truncateMiddle("/home/someone/forger-projects/a-very-long-project-name", 30);
    expect(out).toHaveLength(30);
    expect(out.startsWith("/home/someone")).toBe(true);
    expect(out.endsWith("project-name")).toBe(true);
    expect(out).toContain("…");
  });
  it("leaves short text alone", () => expect(truncateMiddle("/a/b", 30)).toBe("/a/b"));
});

describe("searchableText", () => {
  it("matches the name, the address and the local folder", () => {
    const text = searchableText({ name: "Notes", repoUrl: "local:notes", localPath: "/Home/me/forger-projects/notes" });
    expect(text).toContain("forger-projects");
    expect(text).toContain("notes");
  });
});
