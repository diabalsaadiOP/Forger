import { personaFromAuthenticity } from "./mock-personas";
import { hasFoundation, saveFoundationDoc } from "./mock-docs";
import { draftFor, INTERVIEW_CONFIDENCE, INTERVIEW_UNDERSTOOD, KIND_LABEL, QUESTIONS, QUESTIONS_ROUND_2 } from "./mock-foundation";
import type { FoundationKind, FoundationState, ForgerApi, RunDetail, RunPlan, RunResult, RunStage } from "./types";

type RunApi = Pick<ForgerApi, "getRun" | "approveRun" | "rejectRun" | "cancelRun" | "answerRun" | "resumeRun" | "setRunStageModel">;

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
    "run-138": base({
      id: "run-138",
      projectId: "billing",
      projectName: "Billing service",
      repoUrl: "github.com/optimum/billing",
      request: "Add refunds endpoint",
      status: "failed",
      stage: "Dev",
      personaName: "Fintech API",
      startedAt: ago(5 * 60 * MIN),
      notice: "Dev stopped: the model was overloaded and every retry failed.",
      stages: [architectDone, { label: "Approve plan", state: "done", meta: "Diab" }, { label: "Dev", state: "current", meta: "failed" }, pending("QA"), pending("Review")],
      plan: retryPlan,
    }),
    "run-137": base({
      id: "run-137",
      projectId: "notes-app",
      projectName: "Notes app",
      repoUrl: "local:notes-app",
      request: "Add tags to notes",
      status: "done",
      stage: "Done",
      personaName: "Forger house style",
      startedAt: ago(24 * 60 * MIN),
      mode: "sandbox",
      branchPushed: true,
      notice: "Created the branch forger/run-137 in the local project folder (/home/you/forger-projects/notes-app). Merge it there when you like it.",
      stages: [
        { label: "Architect", state: "done" },
        { label: "Approved by Diab", state: "done" },
        { label: "Dev", state: "done" },
        { label: "QA", state: "done" },
        { label: "Review", state: "done" },
      ],
      result: { ...csvResult, minutes: 18, sendBacks: 0, files: csvResult.files.slice(0, 3), qa: { headline: "All tests pass", detail: "12 tests ran in the sandbox." }, review: { headline: "Approved", notes: ["No findings"] }, graph: ["3 files linked to this run"] },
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

// Foundation workflow (Interview -> Business -> Authenticity -> Design). An agent step "works" for a moment, then the run waits at the next gate.
// shortcut: the working time is a fixed 2.5 s applied lazily when the run is read; the real backend runs the agents
const WORKING_MS = 2500;
const due = new Map<string, { at: number; apply: () => void }>();

// How the interview ended ("93% sure" or "continued at 62%"), shown as the stage's meta once it is done.
const interviewMeta = new WeakMap<FoundationState, string>();

function foundationStages(f: FoundationState): RunStage[] {
  const steps: FoundationState["step"][] = [...(f.interview ? (["interview"] as const) : []), ...f.kinds];
  const at = f.step === "done" ? steps.length : steps.indexOf(f.step);
  const rows = steps.map((s, i): RunStage => {
    const label = s === "interview" ? "Interview" : KIND_LABEL[s as FoundationKind];
    if (i < at) return { label, state: "done", meta: s === "interview" ? (interviewMeta.get(f) ?? "answered") : "approved" };
    if (i > at) return pending(label);
    return f.gate ? { label, state: "gate", note: { text: "You", tone: "warn" } } : { label, state: "current", meta: s === "interview" ? "reviewing answers" : "running" };
  });
  const planGate = f.step === "done";
  return [...rows, planGate ? architectDone : pending("Architect"), planGate ? gatePending : pending("Approve plan"), pending("Dev"), pending("QA"), pending("Review")];
}

function workOn(run: RunDetail, step: "interview" | FoundationKind, then: () => void): void {
  const f = run.foundation!;
  Object.assign(f, { step, gate: undefined, questions: undefined, draft: undefined });
  run.status = "running";
  run.stage = step === "interview" ? "Interview" : KIND_LABEL[step];
  run.stages = foundationStages(f);
  due.set(run.id, { at: Date.now() + WORKING_MS, apply: then });
}

/** The interview asks round `round` (1-based): its questions, how sure Forger is, and what it understood so far. */
function atAnswers(run: RunDetail, round: number): void {
  const f = run.foundation!;
  Object.assign(f, {
    step: "interview",
    gate: "answers",
    draft: undefined,
    rounds: round,
    followUps: round - 1,
    confidence: INTERVIEW_CONFIDENCE[round - 1],
    understood: INTERVIEW_UNDERSTOOD[round - 1],
    questions: round === 1 ? QUESTIONS : QUESTIONS_ROUND_2,
  });
  run.status = "waiting";
  run.stage = "Interview questions";
  run.stages = foundationStages(f);
}

function atReview(run: RunDetail, kind: FoundationKind): void {
  const f = run.foundation!;
  Object.assign(f, { step: kind, gate: "review", draft: draftFor(kind, f.feedback) });
  run.status = "waiting";
  run.stage = `${KIND_LABEL[kind]} review`;
  run.stages = foundationStages(f);
}

function atPlanGate(run: RunDetail): void {
  const f = run.foundation!;
  Object.assign(f, { step: "done", gate: undefined, draft: undefined });
  run.status = "waiting";
  run.stage = "Approval gate";
  run.stages = foundationStages(f);
}

function load(runId: string): RunDetail | null {
  if (empty()) return null;
  if (!store.has(runId)) {
    const run = build()[runId];
    if (!run) return null;
    store.set(runId, run);
  }
  const job = due.get(runId);
  if (job && Date.now() >= job.at) {
    due.delete(runId);
    job.apply();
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
export function startMockRun(project: { id: string; name: string; repoUrl: string; personaName: string }, request: string, interview = false): string {
  // shortcut: one fake id for every started run, no plan until the Architect agent exists (M5); the real POST /projects/:id/runs allocates ids
  const run = base({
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
  });
  due.delete(run.id);
  // A project without documents gets the whole first-run workflow; one that has them needs nothing (the triage said so).
  if (interview && hasFoundation(project.id)) {
    // An interview-based persona interviews and rewrites Authenticity whatever the triage would say; approving it replaces the persona.
    const f: FoundationState = { kinds: ["research", "authenticity"], interview: true, reason: "You chose an interview-based persona, so Forger interviews you and rewrites the Authenticity document.", step: "interview", rounds: 1, qa: [], approved: [] };
    run.foundation = f;
    atAnswers(run, 1);
  } else if (hasFoundation(project.id)) {
    run.foundation = { kinds: [], interview: false, reason: "The approved documents already cover this request.", step: "done", rounds: 0, qa: [], approved: [] };
  } else {
    const f: FoundationState = { kinds: ["research", "business", "authenticity", "design"], interview: true, reason: "This is the project's first run, so Forger writes its foundation documents first.", step: "interview", rounds: 1, qa: [], approved: [] };
    run.foundation = f;
    atAnswers(run, 1);
  }
  store.set(run.id, run);
  return run.id;
}

/** Drops the mock runs of a deleted project (the seeded ones are filtered by the caller). */
export function removeMockRuns(projectId: string): void {
  for (const [id, run] of store) if (run.projectId === projectId) store.delete(id);
}

const stoppedAt = new Map<string, RunDetail>();

export const mockRunApi: RunApi = {
  async getRun(runId) {
    const run = load(runId);
    return run && structuredClone(run);
  },
  async answerRun(runId, answers, done) {
    const run = need(runId, ["waiting"]);
    const f = run.foundation;
    if (f?.gate !== "answers") throw new Error("This run is not waiting for answers.");
    const said = new Map(answers.map((a) => [a.id, a.text.trim()]));
    f.qa.push(...(f.questions ?? []).map((q) => ({ question: q.text, answer: said.get(q.id) || "I don't know" })));
    const round = f.rounds;
    const sure = INTERVIEW_CONFIDENCE[Math.min(round, INTERVIEW_CONFIDENCE.length) - 1]!;
    const next = INTERVIEW_CONFIDENCE[round]; // after this round's answers
    if (!done && next !== undefined && next < 90) {
      // still under 90%: the interview re-reads the answers and asks again
      workOn(run, "interview", () => atAnswers(run, round + 1));
      return structuredClone(run);
    }
    interviewMeta.set(f, done ? `continued at ${sure}%` : `${next ?? sure}% sure`);
    f.confidence = done ? sure : (next ?? sure);
    const first = f.kinds[0]!;
    workOn(run, first, () => atReview(run, first));
    return structuredClone(run);
  },
  async approveRun(runId, note) {
    const run = need(runId, ["waiting"]);
    const f = run.foundation;
    if (f?.gate === "answers") throw new Error("Answer the questions first.");
    if (f?.gate === "review" && f.draft) {
      const { kind, title, content, screens } = f.draft;
      saveFoundationDoc(run.projectId, kind, title, content, screens);
      if (kind === "authenticity") personaFromAuthenticity(run.projectId, run.projectName);
      f.approved.push(kind);
      f.feedback = undefined;
      const next = f.kinds[f.kinds.indexOf(kind) + 1];
      if (next) workOn(run, next, () => atReview(run, next));
      else atPlanGate(run);
      return structuredClone(run);
    }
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
    if (!reason.trim()) throw new Error("A reason is required to send it back.");
    const f = run.foundation;
    if (f?.gate === "answers") throw new Error("Answer the questions first.");
    if (f?.gate === "review" && f.draft) {
      const { kind } = f.draft;
      f.feedback = reason;
      workOn(run, kind, () => atReview(run, kind));
      return structuredClone(run);
    }
    run.status = "running";
    run.stage = "Architect";
    run.stages = run.stages.map((s): RunStage => {
      if (s.label === "Architect") return { label: s.label, state: "current", meta: "revising" };
      return s.state === "gate" ? pending(s.label) : s;
    });
    run.notice = `Sent back to Architect: ${reason}`;
    return structuredClone(run);
  },
  async setRunStageModel(runId, stage, model) {
    const run = need(runId, ["running", "waiting", "failed", "cancelled"]);
    run.stageModels = { ...run.stageModels, [stage]: model };
    return structuredClone(run);
  },
  async resumeRun(runId) {
    const run = need(runId, ["failed", "cancelled"]); // the real API answers 409 for any other status
    const before = stoppedAt.get(runId);
    stoppedAt.delete(runId);
    if (before) Object.assign(run, before); // a cancelled run goes back to where it was: waiting at its gate, or working
    else {
      // a failed run continues in the stage it failed in
      run.status = "running";
      run.notice = undefined;
      run.stages = run.stages.map((s) => (s.label === run.stage ? { ...s, state: "current", meta: "resumed" } : s));
    }
    const f = run.foundation;
    if (run.status === "running" && f && f.step !== "done") {
      const step = f.step;
      workOn(run, step, step === "interview" ? () => atAnswers(run, f.rounds + 1) : () => atReview(run, step));
    }
    return structuredClone(run);
  },
  async cancelRun(runId) {
    const run = need(runId, ["waiting", "running"]);
    due.delete(runId);
    stoppedAt.set(runId, structuredClone(run)); // where Resume goes back to
    run.status = "cancelled";
    run.stage = "Cancelled";
    run.stages = run.stages.map((s) => (s.state === "current" || s.state === "gate" ? pending(s.label) : s));
    return structuredClone(run);
  },
};
