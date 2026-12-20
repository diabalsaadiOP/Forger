import { afterEach, describe, expect, it, vi } from "vitest";
import { httpApi } from "./http";

const reply = (status: number, body?: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body === undefined ? "not json" : JSON.stringify(body), { status })));
afterEach(() => vi.unstubAllGlobals());

describe("repo token calls", () => {
  it("PUTs the token and DELETEs it, surfacing the backend's message", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ repoTokenSet: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await httpApi.setRepoToken("billing", "ghp_x");
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/projects/billing/repo-token"), expect.objectContaining({ method: "PUT", body: '{"token":"ghp_x"}' }));
    await httpApi.clearRepoToken("billing");
    expect(fetchMock).toHaveBeenLastCalledWith(expect.stringContaining("/api/projects/billing/repo-token"), expect.objectContaining({ method: "DELETE" }));
    reply(503, { message: "Repository tokens cannot be stored: FORGER_SECRET is not set." });
    await expect(httpApi.setRepoToken("billing", "ghp_x")).rejects.toThrow("FORGER_SECRET is not set");
  });
});

describe("document and answer calls", () => {
  it("uploads as JSON, answers a run, and surfaces the server's 400 message", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 1 }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    await httpApi.uploadDocument("billing", { name: "spec.md", contentBase64: "aGk=" });
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/projects/billing/documents"), expect.objectContaining({ method: "POST", body: '{"name":"spec.md","contentBase64":"aGk="}' }));
    await httpApi.answerRun("run-1", [{ id: "q1", text: "x" }]);
    expect(fetchMock).toHaveBeenLastCalledWith(expect.stringContaining("/api/runs/run-1/answers"), expect.objectContaining({ body: '{"answers":[{"id":"q1","text":"x"}]}' }));
    await httpApi.answerRun("run-1", [], true);
    expect(fetchMock).toHaveBeenLastCalledWith(expect.stringContaining("/api/runs/run-1/answers"), expect.objectContaining({ body: '{"answers":[],"done":true}' }));
    await httpApi.resumeRun("run-1");
    expect(fetchMock).toHaveBeenLastCalledWith(expect.stringContaining("/api/runs/run-1/resume"), expect.objectContaining({ method: "POST" }));
    await httpApi.saveChatToProject("m 1", "billing");
    expect(fetchMock).toHaveBeenLastCalledWith(expect.stringContaining("/api/chat/messages/m%201/save"), expect.objectContaining({ body: '{"projectId":"billing"}' }));
    reply(400, { message: "Files of that type are not accepted." });
    await expect(httpApi.uploadDocument("billing", { name: "a.exe", contentBase64: "" })).rejects.toThrow("not accepted");
  });
});

describe("project create and delete calls", () => {
  it("POSTs the project, DELETEs it (204 has no body) and surfaces the backend's message", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "DELETE" ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ id: "x" }), { status: 201 })));
    vi.stubGlobal("fetch", fetchMock);
    await httpApi.createProject({ name: "X", repoUrl: "github.com/a/b" });
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/projects"), expect.objectContaining({ method: "POST", body: '{"name":"X","repoUrl":"github.com/a/b"}' }));
    await expect(httpApi.deleteProject("billing")).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenLastCalledWith(expect.stringContaining("/api/projects/billing"), expect.objectContaining({ method: "DELETE" }));
    reply(409, { message: 'A project named "X" already exists.' });
    await expect(httpApi.createProject({ name: "X", repoUrl: "github.com/a/b" })).rejects.toThrow('A project named "X" already exists.');
    reply(404, { message: "Project not found." });
    await expect(httpApi.deleteProject("nope")).rejects.toThrow("Project not found.");
  });
});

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
