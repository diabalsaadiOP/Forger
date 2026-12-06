import { mockRunApi } from "./mock-runs";
import { cannedReply } from "../chat-stream";
import type { ChatThread, ForgerApi, ModelOption, Persona, Project, RoleSetup, RunSetup, RunSummary } from "./types";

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

const personas: Persona[] = [
  { id: "enterprise-saas", name: "Enterprise SaaS", summary: "Formal voice · NestJS conventions · Portal UI kit" },
  { id: "forger-house", name: "Forger house style", summary: "Plain voice · Ponytail rules · Dark dev UI" },
];

const models: ModelOption[] = [
  { id: "claude-opus", label: "Claude Opus · Anthropic" },
  { id: "claude-sonnet", label: "Claude Sonnet · Anthropic" },
  { id: "gpt", label: "GPT · OpenAI" },
  { id: "gemini", label: "Gemini · Google" },
  { id: "qwen3-coder", label: "Qwen 3 Coder · Ollama" },
];

const roles: RoleSetup[] = [
  { role: "architect", label: "1 · Architect", models, defaultModelId: "claude-opus", pinnedSkills: ["gitnexus-plan", "doc-coauthoring"], gate: "Approval gate: you approve the plan" },
  { role: "dev", label: "2 · Dev", models, defaultModelId: "claude-sonnet", pinnedSkills: ["ponytail", "nestjs-auth"] },
  { role: "qa", label: "3 · QA", models, defaultModelId: "qwen3-coder", pinnedSkills: ["webapp-testing", "nestjs-testing"] },
  { role: "review", label: "4 · Review", models, defaultModelId: "gpt", pinnedSkills: ["ponytail-review", "security-audit"] },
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
  async getRunSetup(projectId) {
    const project = (empty() ? [] : projects()).find((p) => p.id === projectId);
    if (!project) return null;
    return {
      project,
      repo: project.repoUrl.replace(/^github\.com\//, ""),
      baseBranch: "main",
      nextBranch: "forger/run-143",
      // the project's own persona first, so it is the default
      personas: [...personas].sort((a, b) => Number(b.id === project.persona.id) - Number(a.id === project.persona.id)),
      roles,
      tools: { skills: { total: project.skillCount, team: project.skillCount - 5, project: 5 }, mcpServers: ["github", "postgres", "figma"].slice(0, project.mcpCount), needsApproval: ["postgres.execute"] },
      similarRuns: [
        { project: "Billing service", title: "Add SAML login", ref: "ADR-012" },
        { project: "HR app", title: "Session timeout policy" },
      ],
    } satisfies RunSetup;
  },
  async startRun() {
    // shortcut: fake id, the run screen and real POST /projects/:id/runs land with the pipeline (M5)
    return { runId: "run-143" };
  },
  ...mockRunApi,
  async getChat(projectId) {
    const project = (empty() ? [] : projects()).find((p) => p.id === projectId);
    if (!project) return null;
    const history = project.id === "client-portal";
    return {
      project,
      title: history ? "How is session expiry handled?" : "New chat",
      roles: roles.map((r) => ({ role: r.role, label: r.label.replace(/^\d · /, "") })),
      models,
      defaultRole: "architect",
      defaultModelId: "claude-sonnet",
      toolsLine: `${project.skillCount} skills · ${project.mcpCount} MCP servers available`,
      messages: history
        ? [
            { id: "m1", role: "user", text: "How is session expiry handled today, and did any other project solve idle timeouts already?" },
            { id: "m2", role: "assistant", speaker: "Architect · Claude Sonnet", ...cannedReply },
          ]
        : [],
    } satisfies ChatThread;
  },
};
