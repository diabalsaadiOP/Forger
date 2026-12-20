import { describe, expect, it, vi } from "vitest";
import { mockRunApi, startMockRun } from "./mock-runs";

// The mock mirrors the backend rules the UI depends on: approve and send back only while waiting, cancel while waiting or running.
describe("mock run state machine", () => {
  it("approve moves a waiting run to Dev, and a second approve is refused", async () => {
    const run = await mockRunApi.approveRun("run-142", "keep it reversible");
    expect(run).toMatchObject({ status: "running", stage: "Dev", notice: "Note passed to Dev: keep it reversible" });
    await expect(mockRunApi.approveRun("run-142")).rejects.toThrow(/can no longer be changed/);
  });

  it("send back needs a reason, then returns the run to the architect", async () => {
    await expect(mockRunApi.rejectRun("run-143", "  ")).rejects.toThrow(/reason is required/i);
    expect(await mockRunApi.rejectRun("run-143", "Cover SSO admins")).toMatchObject({ status: "running", stage: "Architect" });
  });

  it("cancel works while running but not once done, and a done run cannot be approved", async () => {
    expect((await mockRunApi.cancelRun("run-141")).status).toBe("cancelled");
    await expect(mockRunApi.cancelRun("run-139")).rejects.toThrow(/can no longer be changed/);
    await expect(mockRunApi.approveRun("run-139")).rejects.toThrow(/is done/);
  });

  it("a started run belongs to the project it was started from and waits at the gate", async () => {
    const id = startMockRun({ id: "billing", name: "Billing service", repoUrl: "github.com/optimum/billing", personaName: "Fintech API" }, "Add refunds");
    expect(await mockRunApi.getRun(id)).toMatchObject({ projectId: "billing", projectName: "Billing service", request: "Add refunds", status: "waiting" });
  });

  it("a project without documents goes Interview (rounds) -> Research -> Business -> Authenticity -> Design -> plan gate, and approved documents are stored", async () => {
    vi.useFakeTimers();
    try {
      const { mockDocsApi } = await import("./mock-docs");
      const id = startMockRun({ id: "flow-test", name: "Flow", repoUrl: "github.com/a/b", personaName: "P" }, "Build it");
      const first = (await mockRunApi.getRun(id))!;
      expect(first).toMatchObject({ status: "waiting", stage: "Interview questions", foundation: { gate: "answers" } });
      expect(first.stages.map((s) => s.label).slice(0, 5)).toEqual(["Interview", "Research", "Business", "Authenticity", "Design"]);
      expect(first.foundation).toMatchObject({ rounds: 1, confidence: 55 });
      await expect(mockRunApi.approveRun(id)).rejects.toThrow(/Answer the questions first/);
      await mockRunApi.answerRun(id, [{ id: "q1", text: "Founders" }]);
      // still under 90%: the interview reads the answers and asks again
      expect(await mockRunApi.getRun(id)).toMatchObject({ status: "running", stage: "Interview" });
      expect((await mockRunApi.getRun(id))!.stages[0]!.meta).toBe("reviewing answers");
      vi.advanceTimersByTime(3000);
      expect(await mockRunApi.getRun(id)).toMatchObject({ status: "waiting", stage: "Interview questions", foundation: { rounds: 2, confidence: 72 } });
      await mockRunApi.answerRun(id, []);
      expect(await mockRunApi.getRun(id)).toMatchObject({ status: "running", stage: "Research" });
      expect((await mockRunApi.getRun(id))!.stages[0]!.meta).toBe("93% sure");
      for (const kind of ["Research", "Business", "Authenticity", "Design"]) {
        vi.advanceTimersByTime(3000);
        const run = (await mockRunApi.getRun(id))!;
        expect(run).toMatchObject({ status: "waiting", stage: `${kind} review`, foundation: { gate: "review" } });
        if (kind === "Authenticity") expect(run.foundation!.draft!.gate!.passed).toBe(false); // approvable anyway
        if (kind === "Design") expect(run.foundation!.draft!.screens).toHaveLength(3);
        if (kind === "Research") expect(run.foundation!.draft!.content).toContain("## Sources");
        await mockRunApi.approveRun(id);
      }
      expect(await mockRunApi.getRun(id)).toMatchObject({ status: "waiting", stage: "Approval gate", foundation: { step: "done", approved: ["research", "business", "authenticity", "design"] } });
      expect((await mockDocsApi.listDocuments("flow-test")).map((d) => d.kind)).toEqual(["design", "authenticity", "business", "research"]);
      expect((await mockDocsApi.listDocuments("flow-test")).find((d) => d.kind === "design")?.screenCount).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("approving the Authenticity document gives the project a persona", async () => {
    const { personaFromAuthenticity, personaOf, personaRows, mockPersonasApi } = await import("./mock-personas");
    expect(personaOf("persona-test", "")).toEqual({ id: "", name: "Not set yet" });
    personaFromAuthenticity("persona-test", "Persona test");
    expect(personaOf("persona-test", "")).toEqual({ id: "project-authenticity", name: "Persona test (from authenticity)" });
    expect(personaRows("persona-test").find((r) => r.id === "project-authenticity")).toMatchObject({ scope: "project", detail: "From authenticity" });
    await mockPersonasApi.removePersona("persona-test", "project-authenticity");
    expect(personaOf("persona-test", "")).toEqual({ id: "", name: "Not set yet" });
    await expect(mockPersonasApi.addPersona("persona-test", { name: "Enterprise SaaS", summary: "x", scope: "team" })).rejects.toThrow(/already exists/);
    await expect(mockPersonasApi.updatePersona("persona-test", "nope", { name: "a", summary: "b" })).rejects.toThrow(/not found/);
  });

  it("an interview-based run on a project with documents interviews and rewrites Authenticity, then replaces the persona", async () => {
    vi.useFakeTimers();
    try {
      const { personaOf } = await import("./mock-personas");
      const id = startMockRun({ id: "billing", name: "Billing service", repoUrl: "github.com/optimum/billing", personaName: "Interview-based" }, "Re-voice", true);
      const run = (await mockRunApi.getRun(id))!;
      expect(run).toMatchObject({ personaName: "Interview-based", stage: "Interview questions", foundation: { kinds: ["research", "authenticity"] } });
      await mockRunApi.answerRun(id, [], true); // Continue to the next step, from round 1
      expect(await mockRunApi.getRun(id)).toMatchObject({ stage: "Research" });
      expect((await mockRunApi.getRun(id))!.stages[0]!.meta).toBe("continued at 55%");
      vi.advanceTimersByTime(3000);
      await mockRunApi.approveRun(id); // the research draft
      vi.advanceTimersByTime(3000);
      expect(await mockRunApi.getRun(id)).toMatchObject({ stage: "Authenticity review" });
      await mockRunApi.approveRun(id);
      expect(await mockRunApi.getRun(id)).toMatchObject({ stage: "Approval gate", foundation: { step: "done", approved: ["research", "authenticity"] } });
      expect(personaOf("billing", "fintech-api").name).toBe("Billing service (from authenticity)");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a project that already has documents needs no foundation work", async () => {
    const id = startMockRun({ id: "billing", name: "Billing service", repoUrl: "github.com/optimum/billing", personaName: "Fintech API" }, "Again");
    expect((await mockRunApi.getRun(id))!.foundation).toMatchObject({ kinds: [], step: "done" });
  });

  it("an unknown run is null", async () => {
    expect(await mockRunApi.getRun("run-999")).toBeNull();
  });
});

describe("resume", () => {
  it("a failed run continues in the stage it failed in, and only failed or cancelled runs resume", async () => {
    expect(await mockRunApi.getRun("run-138")).toMatchObject({ status: "failed", stage: "Dev" });
    expect(await mockRunApi.resumeRun("run-138")).toMatchObject({ status: "running", stage: "Dev" });
    await expect(mockRunApi.resumeRun("run-138")).rejects.toThrow(/can no longer be changed/);
    await expect(mockRunApi.resumeRun("run-139")).rejects.toThrow(/is done/);
  });
  it("a run cancelled at a foundation gate waits at that gate again", async () => {
    const id = startMockRun({ id: "resume-test", name: "R", repoUrl: "github.com/a/b", personaName: "P" }, "x");
    await mockRunApi.cancelRun(id);
    expect((await mockRunApi.getRun(id))!.status).toBe("cancelled");
    expect(await mockRunApi.resumeRun(id)).toMatchObject({ status: "waiting", stage: "Interview questions", foundation: { gate: "answers" } });
  });
});
