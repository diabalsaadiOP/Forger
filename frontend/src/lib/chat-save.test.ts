import { describe, expect, it } from "vitest";
import { canSaveToProject, defaultSaveProject, saveRequest } from "./chat-save";

const msg = { id: "a1", role: "assistant" as const, sources: [{ n: 1 }] as never[] };

describe("canSaveToProject", () => {
  it("needs a finished assistant answer with sources", () => {
    expect(canSaveToProject(msg, false)).toBe(true);
    expect(canSaveToProject(msg, true)).toBe(false);
    expect(canSaveToProject({ ...msg, failed: "x" }, false)).toBe(false);
    expect(canSaveToProject({ ...msg, sources: [] }, false)).toBe(false);
    expect(canSaveToProject({ ...msg, sources: undefined }, false)).toBe(false);
    expect(canSaveToProject({ ...msg, role: "user" }, false)).toBe(false);
  });
});

describe("save helpers", () => {
  it("preselects the chat's project, else the first", () => {
    const projects = [{ id: "a" }, { id: "b" }];
    expect(defaultSaveProject(projects, "b")).toBe("b");
    expect(defaultSaveProject(projects, "zzz")).toBe("a");
    expect(defaultSaveProject(projects)).toBe("a");
    expect(defaultSaveProject([])).toBe("");
  });
  it("the request needs both ids", () => {
    expect(saveRequest("m1", "p1")).toEqual({ messageId: "m1", projectId: "p1" });
    expect(saveRequest("", "p1")).toBeNull();
    expect(saveRequest("m1", "")).toBeNull();
  });
});
