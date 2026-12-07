import { afterEach, describe, expect, it, vi } from "vitest";
import { httpApi } from "./http";

const reply = (status: number, body?: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body === undefined ? "not json" : JSON.stringify(body), { status })));
afterEach(() => vi.unstubAllGlobals());

describe("http client errors", () => {
  it("surfaces the backend's message for a failed write", async () => {
    reply(409, { message: "This run is done and can no longer be changed." });
    await expect(httpApi.approveRun("run-139")).rejects.toThrow("This run is done and can no longer be changed.");
  });
  it("joins validation messages sent as a list", async () => {
    reply(400, { message: ["reason: A reason is required to send a plan back.", "note: too long"] });
    await expect(httpApi.rejectRun("run-142", "")).rejects.toThrow("reason: A reason is required to send a plan back. note: too long");
  });
  it("falls back to the status when the body is not JSON", async () => {
    reply(502);
    await expect(httpApi.cancelRun("run-1")).rejects.toThrow(/HTTP 502/);
  });
  it("a read returns null on 404 and throws on other errors", async () => {
    reply(404, { message: "Run not found." });
    expect(await httpApi.getRun("run-999")).toBeNull();
    expect(await httpApi.getProject("nope")).toBeNull();
    reply(500, { message: "Internal server error" });
    await expect(httpApi.getRun("run-1")).rejects.toThrow(/HTTP 500/);
  });
});
