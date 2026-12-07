import { describe, expect, it } from "vitest";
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

  it("an unknown run is null", async () => {
    expect(await mockRunApi.getRun("run-999")).toBeNull();
  });
});
