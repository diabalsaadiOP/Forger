import { describe, expect, it } from "vitest";
import { parseGitUrl, resolveOverrides } from "./settings";

describe("parseGitUrl", () => {
  it("accepts https repos and derives the name", () => {
    expect(parseGitUrl(" https://github.com/acme/my-skill.git/ ")).toEqual({ ok: true, url: "https://github.com/acme/my-skill.git", name: "my-skill" });
  });
  it.each(["", "   ", "http://github.com/a/b", "ssh-style:a/b.git", "ssh://github.com/a/b", "https://u:p@github.com/a/b", "https://github.com", "nope", `https://x.com/${"a".repeat(300)}`])(
    "rejects %j",
    (v) => expect(parseGitUrl(v).ok).toBe(false),
  );
});

describe("resolveOverrides", () => {
  const row = (id: string, name: string, scope: "team" | "project", enabled = true) => ({ id, name, scope, description: "", enabled });
  it("marks a team row overridden by an enabled project row of the same name", () => {
    const out = resolveOverrides([row("a", "x", "team"), row("b", "x", "project"), row("c", "y", "team")]);
    expect(out.map((r) => !!r.overriddenBy)).toEqual([true, false, false]);
  });
  it("ignores a disabled project row", () => {
    expect(resolveOverrides([row("a", "x", "team"), row("b", "x", "project", false)])[0].overriddenBy).toBeUndefined();
  });
});
