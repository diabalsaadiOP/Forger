import { describe, expect, it } from "vitest";
import type { RunStage } from "@/lib/api/types";
import { canChangeModel, neighbours, pickStage, stageDoc, stageKey } from "./stage-nav";

const stages: RunStage[] = ["Interview", "Business", "Design", "Approve plan"].map((label) => ({ label, state: "pending" }));

describe("stage navigation", () => {
  it("maps a stage label to its model key; the approval gate has none", () => {
    expect(stageKey("QA")).toBe("qa");
    expect(stageKey("Authenticity")).toBe("authenticity");
    expect(stageKey("Approve plan")).toBeUndefined();
  });
  it("knows which stages end in a document", () => {
    expect(stageDoc("design")).toBe("design");
    expect(stageDoc("dev")).toBeUndefined();
  });
  it("finds the neighbours, and nothing for an unknown stage", () => {
    expect(neighbours(stages, "Business")).toMatchObject({ prev: { label: "Interview" }, next: { label: "Design" } });
    expect(neighbours(stages, "Interview").prev).toBeUndefined();
    expect(neighbours(stages, "Approve plan").next).toBeUndefined();
    expect(neighbours(stages, "Nope")).toEqual({});
  });
  it("ignores an unknown ?stage= value", () => {
    expect(pickStage(stages, "Design")?.label).toBe("Design");
    expect(pickStage(stages, "<script>")).toBeUndefined();
    expect(pickStage(stages, undefined)).toBeUndefined();
  });
  it("a finished run keeps its models", () => {
    expect(canChangeModel("done")).toBe(false);
    expect(canChangeModel("waiting")).toBe(true);
  });
});
