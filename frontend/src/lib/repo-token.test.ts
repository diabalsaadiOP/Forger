import { describe, expect, it } from "vitest";
import { parseRepoToken } from "./repo-token";

describe("parseRepoToken", () => {
  it("accepts and trims a token", () => {
    expect(parseRepoToken("  ghp_Ab-12_x  ")).toEqual({ ok: true, token: "ghp_Ab-12_x" });
    expect(parseRepoToken("a".repeat(255)).ok).toBe(true);
  });
  it.each(["", "   ", "a b", "ab\u0007c", "a\nb", "a".repeat(256), "https://user:ghp_x@github.com/a/b", "tok!"])("rejects %j", (v) => {
    expect(parseRepoToken(v).ok).toBe(false);
  });
  it("never echoes the input in the error", () => {
    expect(JSON.stringify(parseRepoToken("ghp_secret value"))).not.toContain("ghp_secret");
  });
});
