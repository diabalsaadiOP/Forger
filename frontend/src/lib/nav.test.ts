import { describe, expect, it } from "vitest";
import { chatActive, foundationActive, projectsActive, settingsActive, usageActive } from "./nav";

describe("sidebar rules", () => {
  it("Chat is active on /chat only, not on project chats or lookalikes", () => {
    expect(chatActive("/chat")).toBe(true);
    expect(chatActive("/chat/")).toBe(true);
    expect(chatActive("/projects/p1/chat")).toBe(false);
    expect(chatActive("/chatter")).toBe(false);
    expect(chatActive("/projects")).toBe(false);
  });
  it("Projects covers project pages and project chats but not settings or /chat", () => {
    expect(projectsActive("/projects")).toBe(true);
    expect(projectsActive("/projects/p1")).toBe(true);
    expect(projectsActive("/projects/p1/runs/r1")).toBe(true);
    expect(projectsActive("/projects/p1/chat")).toBe(true);
    expect(projectsActive("/projects/p1/settings")).toBe(false);
    expect(projectsActive("/projects/p1/usage")).toBe(false);
    expect(projectsActive("/projects/p1/foundation")).toBe(false);
    expect(projectsActive("/projects/p1/foundation/12")).toBe(false);
    expect(projectsActive("/projects/foundation")).toBe(true);
    expect(projectsActive("/chat")).toBe(false);
  });
  it("Settings follows its own href", () => {
    expect(settingsActive("/projects/p1/settings", "/projects/p1/settings")).toBe(true);
    expect(settingsActive("/projects/p1/chat", "/projects/p1/settings")).toBe(false);
  });
  it("Usage follows its own href", () => {
    expect(usageActive("/projects/p1/usage", "/projects/p1/usage")).toBe(true);
    expect(usageActive("/projects/p1/settings", "/projects/p1/usage")).toBe(false);
  });
  it("Foundation follows its own href, including a document page under it", () => {
    expect(foundationActive("/projects/p1/foundation", "/projects/p1/foundation")).toBe(true);
    expect(foundationActive("/projects/p1/foundation/12", "/projects/p1/foundation")).toBe(true);
    expect(foundationActive("/projects/p1/usage", "/projects/p1/foundation")).toBe(false);
  });
});
