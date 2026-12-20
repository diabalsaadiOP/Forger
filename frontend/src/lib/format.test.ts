import { describe, expect, it } from "vitest";
import type { Project, RunSummary } from "./api/types";
import { diffTotals, formatTokenCount, projectBadge, runBadge, runStats, timeAgo } from "./format";

const now = new Date("2026-12-06T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const MIN = 60_000;

describe("timeAgo", () => {
  it.each([
    [10_000, "just now"],
    [12 * MIN, "12 min ago"],
    [59 * MIN, "59 min ago"],
    [60 * MIN, "1 h ago"],
    [23 * 60 * MIN, "23 h ago"],
    [24 * 60 * MIN, "Yesterday"],
    [2 * 24 * 60 * MIN, "2 days ago"],
  ])("%d ms ago -> %s", (ms, expected) => {
    expect(timeAgo(ago(ms), now)).toBe(expected);
  });

  it("falls back to a date after a week", () => {
    expect(timeAgo(ago(10 * 24 * 60 * MIN), now)).toBe("26 Nov 2026");
  });
});

const base: Project = { id: "p", name: "P", repoUrl: "r", persona: { id: "x", name: "X" }, skillCount: 0, mcpCount: 0, status: "idle" };

describe("projectBadge", () => {
  it("maps each status", () => {
    expect(projectBadge(base)).toEqual({ tone: "good", label: "Idle" });
    expect(projectBadge({ ...base, status: "running", activeStage: "QA" })).toEqual({ tone: "info", label: "Running · QA" });
    expect(projectBadge({ ...base, status: "waiting", waitingCount: 2 })).toEqual({ tone: "warn", label: "2 waiting for approval" });
  });
});

describe("runBadge", () => {
  it("maps each status to a tone and keeps the stage as the label", () => {
    const run = { stage: "QA" } as RunSummary;
    expect(runBadge({ ...run, status: "waiting" }).tone).toBe("warn");
    expect(runBadge({ ...run, status: "running" }).tone).toBe("info");
    expect(runBadge({ ...run, status: "done" }).tone).toBe("good");
    expect(runBadge({ ...run, status: "failed" })).toEqual({ tone: "bad", label: "QA" });
  });
});

describe("run summary helpers", () => {
  it("formats stats with singular and plural", () => {
    expect(runStats(41, 5, 1)).toBe("41 min · 5 stages · 1 send-back");
    expect(runStats(3, 1, 0)).toBe("3 min · 1 stage · 0 send-backs");
  });
  it("sums diff lines", () => {
    expect(diffTotals([{ added: 88, removed: 0 }, { added: 12, removed: 3 }])).toEqual({ added: 100, removed: 3 });
  });
});

describe("formatTokenCount", () => {
  it.each([
    [0, "0"],
    [950, "950"],
    [1000, "1k"],
    [1250, "1.25k"],
    [12_400, "12.4k"],
    [999_999, "1M"],
    [1_000_000, "1M"],
    [1_250_000, "1.25M"],
  ])("%d -> %s", (n, expected) => {
    expect(formatTokenCount(n)).toBe(expected);
  });
});
