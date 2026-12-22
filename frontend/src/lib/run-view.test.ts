import { describe, expect, it } from "vitest";
import { exitPresentation, localBranch, mergeCommand, patchUrl, qaTone, runOutcome, safeGithubUrl, workingCopy } from "./run-view";

describe("safeGithubUrl", () => {
  it("accepts https GitHub branch URLs", () => {
    expect(safeGithubUrl("https://github.com/o/r/tree/forger/run-1")).toBe("https://github.com/o/r/tree/forger/run-1");
    expect(safeGithubUrl("https://www.github.com/o/r")).toBe("https://www.github.com/o/r");
  });
  it("rejects hostile or odd values", () => {
    for (const bad of [
      undefined,
      "",
      "javascript:alert(1)",
      "data:text/html,<script>1</script>",
      "http://github.com/o/r",
      "https://evil.com/o/r",
      "https://github.com.evil.com/x",
      "https://evilgithub.com/x",
      "https://github.com@evil.com/x",
      "https://user:pw@github.com/o/r",
      "https://token@github.com/o/r",
      "https://github.com:8443/o/r",
      "//github.com/o/r",
      "github.com/o/r",
      " javascript:alert(1)",
    ]) {
      expect(safeGithubUrl(bad as string | undefined), String(bad)).toBeNull();
    }
  });
});

describe("exitPresentation", () => {
  it("uses words and an icon", () => {
    expect(exitPresentation({ command: "x", exitCode: 0, timedOut: false })).toMatchObject({ label: "exit 0", ok: true, icon: "✓" });
    expect(exitPresentation({ command: "x", exitCode: 1, timedOut: false })).toMatchObject({ label: "exit 1", ok: false, icon: "✕" });
    expect(exitPresentation({ command: "x", exitCode: 0, timedOut: true })).toMatchObject({ label: "timed out", ok: false });
  });
});

describe("qaTone", () => {
  const ok = { command: "npm test", exitCode: 0, timedOut: false };
  it("follows the evidence in sandbox mode", () => {
    expect(qaTone({ mode: "sandbox" }, { headline: "Tests pass", detail: "", commands: [ok] })).toBe("good");
    expect(qaTone({ mode: "sandbox" }, { headline: "Tests pass", detail: "", commands: [ok, { ...ok, exitCode: 2 }] })).toBe("bad");
    expect(qaTone({ mode: "sandbox" }, { headline: "x", detail: "", commands: [{ ...ok, timedOut: true }] })).toBe("bad");
    expect(qaTone({ mode: "sandbox" }, { headline: "No tests were run: none found", detail: "", commands: [ok] })).toBe("warn");
    expect(qaTone({ mode: "sandbox" }, { headline: "Tests pass", detail: "" })).toBe("warn");
  });
  it("is unchanged for text and seeded runs", () => {
    expect(qaTone({ mode: "text" }, { headline: "Desk check", detail: "" })).toBe("good");
    expect(qaTone({}, { headline: "x", detail: "" })).toBe("good");
  });
});

describe("runOutcome", () => {
  it("links a pushed sandbox branch only when the URL is safe", () => {
    expect(runOutcome({ mode: "sandbox", branchPushed: true }, { branchUrl: "https://github.com/o/r/tree/b" })).toEqual({ kind: "pushed", url: "https://github.com/o/r/tree/b" });
    expect(runOutcome({ mode: "sandbox", branchPushed: true }, { branchUrl: "javascript:alert(1)" })).toEqual({ kind: "pushed-unsafe", text: "javascript:alert(1)" });
    expect(runOutcome({ mode: "sandbox", branchPushed: true }, { branchUrl: "https://github.com.evil.com/x" }).kind).toBe("pushed-unsafe");
  });
  it("gives the notice as the reason when a sandbox run was not pushed", () => {
    expect(runOutcome({ mode: "sandbox", branchPushed: false, notice: "Not pushed: no repository token is set for this project." }, {})).toEqual({
      kind: "not-pushed",
      reason: "Not pushed: no repository token is set for this project.",
    });
  });
  it("keeps text mode and seeded runs as they were", () => {
    expect(runOutcome({ mode: "text", branchPushed: false }, { branchUrl: "https://github.com/o/r" }).kind).toBe("proposal");
    expect(runOutcome({ branchPushed: false }, {}).kind).toBe("proposal");
    expect(runOutcome({}, {}).kind).toBe("legacy");
  });
});

describe("workingCopy", () => {
  it("reads well for each phase", () => {
    expect(workingCopy("Dev", "Preparing sandbox").title).toBe("Preparing the sandbox");
    expect(workingCopy("Dev", "Installing dependencies").title).toBe("Installing dependencies");
    expect(workingCopy("Dev", "Dev working").title).toBe("Dev is working");
    expect(workingCopy("QA", "QA running tests").title).toBe("QA is running the tests");
    expect(workingCopy("Review", "Reviewing").title).toBe("Review is reading the change");
    expect(workingCopy("Review", "Publishing branch").title).toBe("Publishing the branch");
    expect(workingCopy("Architect").title).toBe("The architect is writing the plan");
    expect(workingCopy("Odd").title).toBe("Odd is working");
  });
});

describe("patchUrl", () => {
  it("builds the link from the API base", () => {
    expect(patchUrl("https://api.example.com/", "run-1")).toBe("https://api.example.com/api/runs/run-1/patch");
    expect(patchUrl(undefined, "a/b")).toBe("http://localhost:4000/api/runs/a%2Fb/patch");
  });
});

describe("canResume", () => {
  it("only failed and cancelled runs", async () => {
    const { canResume } = await import("./run-view");
    expect(["failed", "cancelled"].map(canResume)).toEqual([true, true]);
    expect(["running", "waiting", "done"].map(canResume)).toEqual([false, false, false]);
  });
});

describe("local project runs", () => {
  const notice = "Created the branch forger/run-7 in the local project folder (/home/me/forger-projects/notes). The folder was not changed (the folder has uncommitted changes on main). Merge it there when you like it.";
  it("a branch created in the local folder is its own outcome, with no GitHub link", () => {
    expect(runOutcome({ mode: "sandbox", branchPushed: true, notice }, {})).toEqual({ kind: "local", branch: "forger/run-7", path: "/home/me/forger-projects/notes", applied: false });
  });
  it("when the files were put in the folder the outcome says so", () => {
    const done = "Created the branch forger/run-7 in the local project folder (/home/me/forger-projects/notes). Its files are now in the folder.";
    expect(runOutcome({ mode: "sandbox", branchPushed: true, notice: done }, {})).toMatchObject({ kind: "local", applied: true, path: "/home/me/forger-projects/notes" });
  });
  it("GitHub outcomes are unchanged", () => {
    expect(runOutcome({ mode: "sandbox", branchPushed: true, notice: "Pushed." }, { branchUrl: "https://github.com/o/r/tree/b" }).kind).toBe("pushed");
    expect(runOutcome({ mode: "sandbox", branchPushed: false, notice: "Not pushed: no repository token is set for this project." }, {}).kind).toBe("not-pushed");
    expect(runOutcome({ mode: "sandbox", branchPushed: true, notice: "Something else" }, {}).kind).toBe("not-pushed");
  });
  it("localBranch reads the notice", () => {
    expect(localBranch(notice)).toEqual({ branch: "forger/run-7", path: "/home/me/forger-projects/notes", applied: false });
    expect(localBranch("Not pushed: no token")).toBeNull();
    expect(localBranch(undefined)).toBeNull();
  });
  it("the merge command quotes the path", () => {
    expect(mergeCommand("/home/me/my app", "forger/run-7")).toBe('git -C "/home/me/my app" merge forger/run-7');
    expect(mergeCommand('/a"b$c`d', "forger/run-1")).toBe('git -C "/a\\"b\\$c\\`d" merge forger/run-1');
  });
});
