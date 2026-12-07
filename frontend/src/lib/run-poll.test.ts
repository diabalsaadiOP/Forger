import { describe, expect, it } from "vitest";
import { shouldPoll, statusPresentation } from "./run-poll";

describe("shouldPoll", () => {
  it("polls only a running run in a visible tab", () => {
    expect(shouldPoll("running", false)).toBe(true);
    expect(shouldPoll("running", true)).toBe(false);
    for (const s of ["waiting", "done", "failed", "cancelled"]) expect(shouldPoll(s, false)).toBe(false);
  });
});

describe("statusPresentation", () => {
  it("gives every status a word and an icon", () => {
    for (const s of ["running", "waiting", "done", "failed", "cancelled"]) {
      const p = statusPresentation(s, "Dev");
      expect(p.label.length).toBeGreaterThan(0);
      expect(p.icon.length).toBeGreaterThan(0);
    }
    expect(statusPresentation("failed", "QA").label).toBe("Failed · QA");
  });
});
