import { describe, expect, it } from "vitest";
import type { FoundationState, RunDetail } from "./api/types";
import { authGate } from "./api/mock-foundation";
import { buildAnswerRequest, confidenceView, collectAnswers, foundationNote, foundationView, foundationWorking, formatAverage, liftAdvice, scoreWord, withoutScoreTables, foundationPreview } from "./foundation";
import { statusPresentation, shouldPoll } from "./run-poll";
import { workingCopy } from "./run-view";

const f = (over: Partial<FoundationState> = {}): FoundationState => ({ kinds: ["business"], interview: true, reason: "First run", step: "interview", rounds: 1, qa: [], approved: [], ...over });
const run = (status: RunDetail["status"], foundation?: FoundationState) => ({ status, foundation });

describe("foundationView", () => {
  it("maps gate and status to the panel", () => {
    expect(foundationView(run("waiting", f({ gate: "answers", questions: [{ id: "q1", text: "?", why: "." }] })))).toEqual({ kind: "answers" });
    expect(foundationView(run("waiting", f({ gate: "review", draft: { kind: "business", title: "T", content: "x" } })))).toEqual({ kind: "review" });
    expect(foundationView(run("running", f({ step: "business" })))).toEqual({ kind: "working" });
  });
  it("says so when a gate has nothing to show", () => {
    expect(foundationView(run("waiting", f({ gate: "answers", questions: [] })))).toEqual({ kind: "empty" });
    expect(foundationView(run("waiting", f({ gate: "review" })))).toEqual({ kind: "empty" });
  });
  it("shows nothing for older runs, the plan gate and a finished workflow", () => {
    expect(foundationView(run("waiting"))).toEqual({ kind: "none" });
    expect(foundationView(run("waiting", f({ step: "done" })))).toEqual({ kind: "none" });
    expect(foundationView(run("running", f({ step: "done" })))).toEqual({ kind: "none" });
    expect(foundationView(run("cancelled", f({ gate: "answers" })))).toEqual({ kind: "none" });
  });
});

describe("working copy and notes", () => {
  it("names the document being written", () => {
    expect(foundationWorking("Interview")).toBe("Preparing the interview questions…");
    expect(foundationWorking("Business")).toBe("Writing the Business document…");
    expect(foundationWorking("Design")).toBe("Writing the Design document…");
    expect(foundationWorking("Dev")).toBeNull();
    expect(workingCopy("Business").body).toMatch(/updates by itself/);
  });
  it("one muted line for an empty workflow, one for what was approved", () => {
    expect(foundationNote(f({ kinds: [], reason: "Nothing new", step: "done" }))).toBe("Foundation: Nothing new");
    expect(foundationNote(f({ kinds: [], reason: "" }))).toBeNull();
    expect(foundationNote(f({ step: "done", approved: ["business", "design"] }))).toBe("Approved this run: Business, Design");
    expect(foundationNote(f({ step: "business", approved: [] }))).toBeNull();
    expect(foundationNote(undefined)).toBeNull();
  });
});

describe("run polling and status for the new stages", () => {
  it("polls while a foundation step works, not while it waits for the founder", () => {
    expect(shouldPoll("running", false)).toBe(true);
    expect(shouldPoll("waiting", false)).toBe(false);
  });
  it("says what the founder is asked for", () => {
    expect(statusPresentation("waiting", "Interview questions", "answers").label).toBe("Waiting for your answers");
    expect(statusPresentation("waiting", "Business review", "review").label).toBe("Waiting for your review");
    expect(statusPresentation("waiting", "Approval gate").label).toBe("Waiting for your approval");
    expect(statusPresentation("running", "Business").label).toBe("Running · Business");
  });
});

describe("authenticity helpers", () => {
  it("words for scores and the average", () => {
    expect([0, 1, 2].map(scoreWord)).toEqual(["Generic", "Assumed", "Evidenced"]);
    expect(formatAverage(1.3125)).toBe("1.31 of 2");
  });
  it("tells what would lift a gate that does not pass", () => {
    const gate = authGate();
    expect(gate.passed).toBe(false);
    const advice = liftAdvice(gate);
    expect(advice).toMatch(/rule 2/);
    expect(advice).toContain(gate.failing[0]!.name);
    expect(liftAdvice({ ...gate, rules: [], failing: [] })).toBe("nothing is flagged");
  });
});

describe("collectAnswers", () => {
  const qs = [{ id: "q1" }, { id: "q2" }];
  const form = (o: Record<string, string>) => Object.entries(o).reduce((fd, [k, v]) => (fd.set(k, v), fd), new FormData());
  it("sends the non-empty answers, trimmed, and nothing when skipped", () => {
    expect(collectAnswers(qs, form({ "answer-q1": " yes ", "answer-q2": "  " }), false)).toEqual([{ id: "q1", text: "yes" }]);
    expect(collectAnswers(qs, form({ "answer-q1": "yes" }), true)).toEqual([]);
  });
  it("ignores fields that are not questions of this run", () => {
    expect(collectAnswers(qs, form({ "answer-zzz": "x" }), false)).toEqual([]);
  });
});

describe("withoutScoreTables", () => {
  it("keeps the rules and the brief, drops the score table and what follows, and leaves other text alone", () => {
    const doc = "# Authenticity profile\n\n## Rules for builders\n- ALWAYS: x\n\n## Design brief\nCalm.\n\n## Profile and scores\n| a |\n\n## Pass rules\n- Rule 1";
    expect(withoutScoreTables(doc)).toBe("# Authenticity profile\n\n## Rules for builders\n- ALWAYS: x\n\n## Design brief\nCalm.");
    expect(withoutScoreTables("# Business\ntext")).toBe("# Business\ntext");
  });
});

describe("foundationPreview", () => {
  const all = [{ kind: "business", version: 1 }, { kind: "authenticity", version: 2 }, { kind: "design", version: 1 }] as const;
  it("the first run of a project writes everything, interview included", () => {
    expect(foundationPreview([], "enterprise-saas").map((r) => [r.label, r.runs])).toEqual([["Interview", true], ["Business", true], ["Authenticity", true], ["Design", true]]);
  });
  it("later runs skip what is approved, and say which version", () => {
    const rows = foundationPreview([...all], "enterprise-saas");
    expect(rows.every((r) => !r.runs)).toBe(true);
    expect(rows[2]!.text).toBe("Approved v2: refreshed only if the change needs it");
  });
  it("the interview-based persona choice interviews and rewrites Authenticity only", () => {
    expect(foundationPreview([...all], "interview").map((r) => [r.label, r.runs])).toEqual([["Interview", true], ["Business", false], ["Authenticity", true], ["Design", false]]);
  });
  it("shows a Research row after the Interview when the backend reports it", () => {
    expect(foundationPreview([], "x", { available: true }).map((r) => [r.label, r.runs])).toEqual([["Interview", true], ["Research", true], ["Business", true], ["Authenticity", true], ["Design", true]]);
    const later = foundationPreview([...all], "x", { available: true });
    expect(later[1]).toMatchObject({ label: "Research", runs: false });
    expect(foundationPreview([...all], "interview", { available: true })[1]).toMatchObject({ label: "Research", runs: true });
    expect(foundationPreview([], "x", { available: false })[1]).toMatchObject({ label: "Research", runs: false, text: expect.stringContaining("TAVILY_API_KEY") });
  });
  it("a research document alone does not make it a later run", () => {
    expect(foundationPreview([{ kind: "research", version: 1 }], "x")[0]).toMatchObject({ label: "Interview", runs: true });
  });
  it("a missing document is written even on a later run", () => {
    expect(foundationPreview([{ kind: "business", version: 1 }], "x").map((r) => [r.label, r.runs])).toEqual([["Interview", false], ["Business", false], ["Authenticity", true], ["Design", true]]);
  });
});

describe("interview helpers", () => {
  it("confidence as a percent and a word", () => {
    expect(confidenceView(55)).toEqual({ percent: 55, word: "Getting there" });
    expect(confidenceView(72.4)).toEqual({ percent: 72, word: "Nearly there" });
    expect(confidenceView(93)).toEqual({ percent: 93, word: "Confident" });
    expect(confidenceView(12)).toEqual({ percent: 12, word: "Just starting" });
    expect(confidenceView(140)?.percent).toBe(100);
    expect(confidenceView(undefined)).toBeNull();
  });
  it("the answers request carries done only for Continue", () => {
    const fd = new FormData();
    fd.set("answer-q1", " yes ");
    expect(buildAnswerRequest([{ id: "q1" }, { id: "q2" }], fd, "send")).toEqual({ answers: [{ id: "q1", text: "yes" }], done: false });
    expect(buildAnswerRequest([{ id: "q1" }], fd, "continue")).toEqual({ answers: [{ id: "q1", text: "yes" }], done: true });
    expect(buildAnswerRequest([{ id: "q1" }], new FormData(), "continue")).toEqual({ answers: [], done: true });
  });
  it("working titles for the new steps", () => {
    expect(foundationWorking("Interview", "reviewing answers")).toBe("Reading your answers…");
    expect(foundationWorking("Research")).toBe("Searching the web…");
    expect(workingCopy("Interview", "reviewing answers").title).toBe("Interview is working");
  });
});
