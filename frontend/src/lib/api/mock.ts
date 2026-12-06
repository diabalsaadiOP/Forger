import type { ForgerApi, Project, RunSummary } from "./types";

// Sample data from docs/design/screens/projects-*.html. Times are relative to module load.
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const projects = (): Project[] => [
  {
    id: "client-portal",
    name: "Client portal",
    repoUrl: "github.com/optimum/client-portal",
    persona: { id: "enterprise-saas", name: "Enterprise SaaS" },
    skillCount: 14,
    mcpCount: 3,
    status: "waiting",
    waitingCount: 1,
    lastRun: { request: "Add SSO login", startedAt: ago(12 * MIN) },
  },
  {
    id: "billing",
    name: "Billing service",
    repoUrl: "github.com/optimum/billing",
    persona: { id: "fintech-api", name: "Fintech API" },
    skillCount: 9,
    mcpCount: 2,
    status: "running",
    activeStage: "QA",
    lastRun: { request: "Retry failed webhooks", startedAt: ago(3 * MIN) },
  },
  {
    id: "forger",
    name: "Forger",
    repoUrl: "github.com/diabalsaadiOP/Forger",
    persona: { id: "forger-house", name: "Forger house style" },
    skillCount: 22,
    mcpCount: 2,
    status: "idle",
    lastRun: { request: "Health check endpoint", startedAt: ago(2 * DAY) },
  },
];

const runs = (): RunSummary[] => [
  { id: "run-142", projectId: "client-portal", projectName: "Client portal", request: "Add SSO login with Google", status: "waiting", stage: "Approval gate", branch: "forger/run-142", startedAt: ago(12 * MIN) },
  { id: "run-141", projectId: "billing", projectName: "Billing service", request: "Retry failed webhooks with backoff", status: "running", stage: "QA", branch: "forger/run-141", startedAt: ago(3 * MIN) },
  { id: "run-139", projectId: "billing", projectName: "Billing service", request: "Export invoices as CSV", status: "done", stage: "Done", branch: "forger/run-139", startedAt: ago(DAY) },
];

// FORGER_MOCK_EMPTY=1 returns no projects or runs, to exercise the empty state.
const empty = () => process.env.FORGER_MOCK_EMPTY === "1";

export const mockApi: ForgerApi = {
  async getSession() {
    // shortcut: single hard-coded team and user, replace with the real session when auth lands (M1)
    return { user: { name: "Diab Al Sadi", role: "owner" }, team: { id: "optimum", name: "Optimum Partners" } };
  },
  async listProjects() {
    return empty() ? [] : projects();
  },
  async listRecentRuns() {
    return empty() ? [] : runs();
  },
};
