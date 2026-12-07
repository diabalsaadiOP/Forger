import type { ForgerApi, RunDetail, RunPlan, RunResult, RunStage } from "./types";

type RunApi = Pick<ForgerApi, "getRun" | "approveRun" | "rejectRun" | "cancelRun">;

const MIN = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const gatePending: RunStage = { label: "Approve plan", state: "gate", note: { text: "You", tone: "warn" } };
const pending = (label: string): RunStage => ({ label, state: "pending" });
const architectDone: RunStage = { label: "Architect", state: "done", meta: "4m 10s" };

const ssoPlan: RunPlan = {
  model: "Claude Opus",
  tokens: "18.2k tokens",
  personaCheck: "6 of 6 rules pass",
  approach:
    "Add Google as an OpenID Connect provider next to the existing email and password login. Organizations get an `enforceSso` flag; when set, password login is refused for that organization's admins.",
  changes: ["`auth/google.strategy.ts`: new OIDC strategy", "`organizations`: migration adds `enforce_sso`", "Login page: “Continue with Google” button, Portal UI kit"],
  decision: { title: "Decision recorded · ADR-031", text: "Use OIDC over SAML for Google; reuses the session model from Billing service ADR-012." },
  promptLayers: [
    { label: "1 · Platform rules", kind: "fixed" },
    { label: "2 · Architect role", kind: "fixed" },
    { label: "3 · Enterprise SaaS", kind: "persona" },
    { label: "4 · Task prompt", kind: "generated" },
  ],
  toolCalls: ["graph_search “sso login”", "code_context AuthService", "load_skill gitnexus-plan", "github.read_file auth.module.ts"],
  toolCallTotal: 7,
};

const retryPlan: RunPlan = {
  model: "Claude Opus",
  tokens: "12.6k tokens",
  personaCheck: "5 of 5 rules pass",
  approach: "Retry failed webhook deliveries with exponential backoff (1 min, 5 min, 30 min) and give up after five attempts. Attempts are stored in `webhook_deliveries`.",
  changes: ["`webhooks/retry.service.ts`: backoff scheduler", "`webhook_deliveries`: migration adds `attempt` and `next_try_at`"],
  promptLayers: [
    { label: "1 · Platform rules", kind: "fixed" },
    { label: "2 · Architect role", kind: "fixed" },
    { label: "3 · Fintech API", kind: "persona" },
    { label: "4 · Task prompt", kind: "generated" },
  ],
  toolCalls: ["graph_search “webhook retry”", "code_context WebhookService"],
  toolCallTotal: 2,
};

const csvResult: RunResult = {
  minutes: 41,
  sendBacks: 1,
  files: [
    { path: "src/invoices/export-csv.service.ts", added: 88, removed: 0 },
    { path: "src/invoices/invoices.controller.ts", added: 12, removed: 3 },
    { path: "src/invoices/csv-escape.ts", added: 41, removed: 0 },
    { path: "web/app/invoices/page.tsx", added: 22, removed: 15 },
    { path: "test/invoices/export-csv.e2e-spec.ts", added: 51, removed: 0 },
  ],
  qa: { headline: "All tests pass · attempt 2", detail: "Attempt 1 failed: values starting with “=” were not escaped. Sent back to Dev, fixed in the escape helper." },
  review: { headline: "Approved with 2 notes", notes: ["security-audit: CSV formula injection covered, no findings", "Persona check: 5 of 5 rules pass"] },
  graph: ["ADR-044 · Stream CSV exports", "4 artifacts · plan, patch, test report, review", "5 files linked to this run"],
};

type Seed = Pick<RunDetail, "id" | "projectId" | "projectName" | "repoUrl" | "request" | "status" | "stage" | "personaName" | "startedAt" | "stages"> & Partial<RunDetail>;
const base = (r: Seed): RunDetail => ({ branch: `forger/${r.id}`, startedBy: "Diab", ...r });

const build = (): Record<string, RunDetail> => {
  const sso = (id: string, request: string, startedAt: string) =>
    base({
      id,
      projectId: "client-portal",
      projectName: "Client portal",
      repoUrl: "github.com/optimum/client-portal",
      request,
      status: "waiting",
      stage: "Approval gate",
      personaName: "Enterprise SaaS",
      startedAt,
      stages: [architectDone, gatePending, pending("Dev"), pending("QA"), pending("Review")],
      plan: ssoPlan,
    });
  return {
    "run-142": sso("run-142", "Add SSO login with Google", ago(12 * MIN)),
    // run-143 is what the New run screen's mock startRun returns
    "run-143": sso("run-143", "Add SSO login with Google", ago(MIN)),
    "run-141": base({
      id: "run-141",
      projectId: "billing",
      projectName: "Billing service",
      repoUrl: "github.com/optimum/billing",
      request: "Retry failed webhooks with backoff",
      status: "running",
      stage: "QA",
      personaName: "Fintech API",
      startedAt: ago(3 * MIN),
      stages: [architectDone, { label: "Approve plan", state: "done", meta: "Diab" }, { label: "Dev", state: "done", meta: "1m 52s" }, { label: "QA", state: "current", meta: "running" }, pending("Review")],
      plan: retryPlan,
    }),
    "run-139": base({
      id: "run-139",
      projectId: "billing",
      projectName: "Billing service",
      repoUrl: "github.com/optimum/billing",
      request: "Export invoices as CSV",
      status: "done",
      stage: "Done",
      personaName: "Fintech API",
      startedAt: ago(24 * 60 * MIN),
      stages: [
        { label: "Architect", state: "done" },
        { label: "Approved by Diab", state: "done" },
        { label: "Dev", state: "done", meta: "2 attempts" },
        { label: "QA", state: "done", note: { text: "sent back once", tone: "warn" } },
        { label: "Review", state: "done" },
      ],
      result: csvResult,
    }),
  };
};

// shortcut: run state lives in memory per server process, a restart resets it; replaced by the real run endpoints and SSE (M5)
const store = new Map<string, RunDetail>();
const empty = () => process.env.FORGER_MOCK_EMPTY === "1";

function load(runId: string): RunDetail | null {
  if (empty()) return null;
  if (!store.has(runId)) {
    const run = build()[runId];
    if (!run) return null;
    store.set(runId, run);
  }
  return store.get(runId)!;
}

function need(runId: string, allowed: RunDetail["status"][]): RunDetail {
  const run = load(runId);
  if (!run) throw new Error("Run not found.");
  if (!allowed.includes(run.status)) throw new Error(`This run is ${run.status} and can no longer be changed.`);
  return run;
}

/** Starts a run for a project: the mock keeps one slot, `run-143`, and it belongs to the project that started it. */
export function startMockRun(project: { id: string; name: string; repoUrl: string; personaName: string }, request: string): string {
  // shortcut: one fake id for every started run, no plan until the Architect agent exists (M5); the real POST /projects/:id/runs allocates ids
  store.set(
    "run-143",
    base({
      id: "run-143",
      projectId: project.id,
      projectName: project.name,
      repoUrl: project.repoUrl,
      request,
      status: "waiting",
      stage: "Approval gate",
      personaName: project.personaName,
      startedAt: new Date().toISOString(),
      stages: [architectDone, gatePending, pending("Dev"), pending("QA"), pending("Review")],
    }),
  );
  return "run-143";
}

/** Drops the mock runs of a deleted project (the seeded ones are filtered by the caller). */
export function removeMockRuns(projectId: string): void {
  for (const [id, run] of store) if (run.projectId === projectId) store.delete(id);
}

export const mockRunApi: RunApi = {
  async getRun(runId) {
    const run = load(runId);
    return run && structuredClone(run);
  },
  async approveRun(runId, note) {
    const run = need(runId, ["waiting"]);
    run.status = "running";
    run.stage = "Dev";
    run.stages = run.stages.map((s): RunStage => {
      if (s.state === "gate") return { label: s.label, state: "done", meta: "Diab" };
      if (s.label === "Dev") return { ...s, state: "current", meta: "running" };
      return s;
    });
    run.notice = note ? `Note passed to Dev: ${note}` : undefined;
    return structuredClone(run);
  },
  async rejectRun(runId, reason) {
    const run = need(runId, ["waiting"]);
    if (!reason.trim()) throw new Error("A reason is required to send a plan back.");
    run.status = "running";
    run.stage = "Architect";
    run.stages = run.stages.map((s): RunStage => {
      if (s.label === "Architect") return { label: s.label, state: "current", meta: "revising" };
      return s.state === "gate" ? pending(s.label) : s;
    });
    run.notice = `Sent back to Architect: ${reason}`;
    return structuredClone(run);
  },
  async cancelRun(runId) {
    const run = need(runId, ["waiting", "running"]);
    run.status = "cancelled";
    run.stage = "Cancelled";
    run.stages = run.stages.map((s) => (s.state === "current" || s.state === "gate" ? pending(s.label) : s));
    return structuredClone(run);
  },
};
