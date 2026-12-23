import { describe, expect, it } from "vitest";
import type { LiveJob } from "@/lib/api/types";
import { canUndo, changeTotals, diffLineKind, pollMs } from "./live-edit";

const job = (over: Partial<LiveJob> = {}): LiveJob => ({ id: "e1", message: "m", status: "done", events: [], startedAt: "2026-12-23T10:00:00Z", ...over });

describe("live edit view helpers", () => {
  it("classifies diff lines by their sign", () => {
    expect(["+++ b/a.ts", "--- a/a.ts", "@@ -1,2 +1,2 @@", "+new", "-old", " same"].map(diffLineKind)).toEqual(["meta", "meta", "hunk", "add", "del", "ctx"]);
  });
  it("polls fast only while an edit runs", () => {
    expect(pollMs([job({ status: "running" })])).toBe(1000);
    expect(pollMs([job()])).toBe(8000);
  });
  it("only the newest kept change can be undone", () => {
    const a = job({ id: "a", outcome: "committed" });
    const b = job({ id: "b", outcome: "committed" });
    expect(canUndo(a, [a, b])).toBe(false);
    expect(canUndo(b, [a, b])).toBe(true);
    expect(canUndo(job({ outcome: "too_big" }), [])).toBe(false);
  });
  it("totals the files and lines of an edit", () => {
    expect(changeTotals(job())).toBeNull();
    expect(changeTotals(job({ events: [{ type: "file", path: "a", isNew: false, added: 3, removed: 1, diff: "" }, { type: "file", path: "b", isNew: true, added: 9, removed: 0, diff: "" }] }))).toBe("2 files · +12 −1");
  });
});
