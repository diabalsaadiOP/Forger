import { findMockThread, savedAnswerTitle, latestMockThread, listMockThreads, type MockThread } from "./mock-chat";
import { addMockUpload, foundationDocuments, mockDocsApi, removeMockDocs } from "./mock-docs";
import { INTERVIEW_PERSONA } from "../persona-input";
import { choosePersona, mockPersonasApi, personaOf, personaRows, projectPersonas, removeMockPersonas, teamPersonas } from "./mock-personas";
import { mockPreviewApi } from "./mock-preview";
import { mockRunApi,removeMockRuns, startMockRun } from "./mock-runs";
import type { ChatThread, ForgerApi, WorkspaceChatThread, ModelOption, Project, RoleSetup, RunSetup, RunSummary, SettingItem, SettingsTab } from "./types";

// Sample data from docs/design/screens/projects-*.html. Times are relative to module load.
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

// Where a local project's git folder goes (the backend default is ~/forger-projects/<project-id>).
const LOCAL_ROOT = "/home/you/forger-projects";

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
  {
    id: "notes-app",
    name: "Notes app",
    repoUrl: "local:notes-app",
    localPath: `${LOCAL_ROOT}/notes-app`,
    persona: { id: "forger-house", name: "Forger house style" },
    skillCount: 6,
    mcpCount: 0,
    status: "idle",
    lastRun: { request: "Add tags to notes", startedAt: ago(DAY) },
  },
];

const runs = (): RunSummary[] => [
  { id: "run-142", projectId: "client-portal", projectName: "Client portal", request: "Add SSO login with Google", status: "waiting", stage: "Approval gate", branch: "forger/run-142", startedAt: ago(12 * MIN) },
  { id: "run-141", projectId: "billing", projectName: "Billing service", request: "Retry failed webhooks with backoff", status: "running", stage: "QA", branch: "forger/run-141", startedAt: ago(3 * MIN) },
  { id: "run-138", projectId: "billing", projectName: "Billing service", request: "Add refunds endpoint", status: "failed", stage: "Dev", branch: "forger/run-138", startedAt: ago(5 * 60 * MIN) },
  { id: "run-137", projectId: "notes-app", projectName: "Notes app", request: "Add tags to notes", status: "done", stage: "Done", branch: "forger/run-137", startedAt: ago(DAY) },
  { id: "run-139", projectId: "billing", projectName: "Billing service", request: "Export invoices as CSV", status: "done", stage: "Done", branch: "forger/run-139", startedAt: ago(DAY) },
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

// Settings rows from docs/design/screens/settings-*.html. Skills are mutable per project for the session;
// the other tabs are fixed mock rows. shortcut: in-memory module state, replaced by the backend (M2).
const t = (id: string, name: string, description: string, detail?: string, enabled?: boolean): SettingItem => ({ id, name, description, detail, enabled, scope: "team" });
const p = (id: string, name: string, description: string, detail?: string, enabled?: boolean): SettingItem => ({ id, name, description, detail, enabled, scope: "project" });
const seedSettings = (): Record<SettingsTab, SettingItem[]> => ({
  skills: [
    t("ponytail", "ponytail", "Smallest complete change; reuse before writing", "Dev", true),
    t("security-audit", "security-audit", "Audit auth, input handling, secrets, dependencies", "Review", true),
    p("portal-ui-kit", "portal-ui-kit", "Client portal components and layout rules", "Dev", true),
    t("nestjs-auth", "nestjs-auth", "Authentication and authorization in NestJS", undefined, true),
    t("brand-guidelines", "brand-guidelines", "Team brand colors and typography", undefined, false),
  ],
  mcp: [
    t("github", "github", "Repos, branches and pull requests", "HTTP", true),
    t("postgres", "postgres", "Read-only queries; execute needs approval", "stdio", true),
    p("figma", "figma", "Design files for the portal", "HTTP", true),
    p("github-project", "github", "Client portal repo only, narrower token", "HTTP", true),
  ],
  personas: [], // served by mock-personas.ts
  roles: [
    t("architect", "Architect", "Plans the change; you approve before code", "Claude Opus"),
    t("dev", "Dev", "Writes the change on a branch", "Claude Sonnet"),
    t("qa", "QA", "Runs tests and checks the UI", "Qwen 3 Coder"),
    p("review", "Review", "Security and ponytail review, stricter for the portal", "GPT"),
  ],
  models: [
    t("anthropic", "Anthropic", "Shared API key", "Claude Opus, Sonnet"),
    t("openai", "OpenAI", "Shared API key", "GPT"),
    t("ollama", "Ollama", "Local endpoint http://localhost:11434", "Qwen 3 Coder"),
    p("client-key", "Anthropic (client key)", "Client's own key, this project only", "Claude Sonnet"),
  ],
});
const settingsByProject = new Map<string, Record<SettingsTab, SettingItem[]>>();
const settingsOf = (projectId: string) => {
  let s = settingsByProject.get(projectId);
  if (!s) settingsByProject.set(projectId, (s = seedSettings()));
  return s;
};

// FORGER_MOCK_EMPTY=1 returns no projects or runs, to exercise the empty state.
const empty = () => process.env.FORGER_MOCK_EMPTY === "1";
// shortcut: the repo-token flag lives in memory (the mock never stores the token itself), the real backend persists it encrypted
const withToken = new Set<string>();
const withFlag = (p: Project): Project => ({ ...p, persona: personaOf(p.id, p.persona.id), repoTokenSet: withToken.has(p.id) });
// shortcut: created and deleted projects live in memory per server process, a restart resets them; the real backend persists them
const created: Project[] = [];
const removed = new Set<string>();
const allProjects = () => (empty() ? [] : [...projects().filter((p) => !removed.has(p.id)), ...created].map(withFlag));
const findProject = (id: string) => allProjects().find((p) => p.id === id);
const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "") || "project";

const projectChat = (project: Project, thread?: MockThread): ChatThread => ({
  webSearch: { available: true },
  project,
  title: thread?.title ?? "New chat",
  roles: roles.map((r) => ({ role: r.role, label: r.label.replace(/^\d · /, "") })),
  models,
  defaultRole: "architect",
  defaultModelId: "claude-sonnet",
  toolsLine: `${project.skillCount} skills · ${project.mcpCount} MCP servers available`,
  messages: thread?.messages ?? [],
});

const workspaceChat = (thread?: MockThread): WorkspaceChatThread => {
  const list = empty() ? [] : projects();
  return {
    webSearch: { available: true }, // mock: web search is on
    title: thread?.title ?? "New chat",
    models: [
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite · Google" },
      { id: "gemini-3-flash-preview", label: "Gemini 3 Flash (preview) · Google" },
    ],
    defaultModelId: "gemini-3.5-flash-lite",
    messages: thread?.messages ?? [],
    projects: list.map((p) => ({ id: p.id, name: p.name })),
    toolsLine: `Searches the knowledge graph of ${list.length} ${list.length === 1 ? "project" : "projects"}. No web search.`,
  };
};

export const mockApi: ForgerApi = {
  async getSession() {
    // shortcut: single hard-coded team and user, replace with the real session when auth lands (M1)
    return { user: { name: "Diab Al Sadi", role: "owner" }, team: { id: "optimum", name: "Optimum Partners" } };
  },
  async listProjects() {
    return allProjects();
  },
  async createProject({ name, repoUrl, personaId }) {
    const id = slugify(name);
    if (id === "new") throw new Error('"new" is reserved. Choose another project name.');
    if (personaId && personaId !== INTERVIEW_PERSONA && !teamPersonas().some((x) => x.id === personaId)) throw new Error("Choose one of the team personas.");
    const clash = allProjects().find((p) => p.id === id);
    if (clash && !repoUrl && clash.localPath) throw new Error(`A folder named ${id} already exists in ${LOCAL_ROOT}. Choose another project name.`);
    if (clash) throw new Error(`A project named "${name}" already exists.`);
    // no GitHub repository: the real server creates a local git folder (README, .gitignore, a first commit on main)
    const project: Project = { id, name, ...(repoUrl ? { repoUrl } : { repoUrl: `local:${id}`, localPath: `${LOCAL_ROOT}/${id}` }), persona: { id: "", name: "Not set yet" }, skillCount: 0, mcpCount: 0, status: "idle" };
    created.push(project);
    choosePersona(id, personaId === INTERVIEW_PERSONA ? "" : (personaId ?? ""));
    return withFlag(project);
  },
  async deleteProject(projectId) {
    if (!findProject(projectId)) throw new Error("Project not found.");
    removed.add(projectId);
    const i = created.findIndex((p) => p.id === projectId);
    if (i >= 0) created.splice(i, 1);
    withToken.delete(projectId);
    settingsByProject.delete(projectId);
    removeMockRuns(projectId);
    removeMockDocs(projectId);
    removeMockPersonas(projectId);
  },
  async listPersonas() {
    return teamPersonas();
  },
  async getProject(projectId) {
    return findProject(projectId) ?? null;
  },
  async listRecentRuns() {
    return empty() ? [] : runs().filter((r) => !removed.has(r.projectId));
  },
  async getRunSetup(projectId) {
    const project = findProject(projectId);
    if (!project) return null;
    return {
      project,
      repo: project.localPath ?? project.repoUrl.replace(/^github\.com\//, ""),
      baseBranch: "main",
      nextBranch: "forger/run-143",
      // the project's own persona first, so it is the default
      personas: projectPersonas(project.id).sort((a, b) => Number(b.id === project.persona.id) - Number(a.id === project.persona.id)),
      roles,
      foundation: { documents: foundationDocuments(project.id), research: { available: true } },
      tools: { skills: { total: project.skillCount, team: project.skillCount - 5, project: 5 }, mcpServers: ["github", "postgres", "figma"].slice(0, project.mcpCount), needsApproval: ["postgres.execute"] },
      similarRuns: [
        { project: "Billing service", title: "Add SAML login", ref: "ADR-012" },
        { project: "HR app", title: "Session timeout policy" },
      ],
    } satisfies RunSetup;
  },
  async startRun(projectId, input) {
    const project = findProject(projectId);
    if (!project) throw new Error("Project not found.");
    const interview = input.personaId === INTERVIEW_PERSONA;
    const personaName = interview ? "Interview-based" : input.personaId ? (projectPersonas(project.id).find((x) => x.id === input.personaId)?.name ?? project.persona.name) : project.persona.name;
    return { runId: startMockRun({ id: project.id, name: project.name, repoUrl: project.repoUrl, personaName }, input.request, interview) };
  },
  ...mockRunApi,
  ...mockPreviewApi,
  ...mockDocsApi,
  ...mockPersonasApi,
  async getChat(projectId) {
    const project = findProject(projectId);
    return project ? projectChat(project, latestMockThread(project.id)) : null;
  },
  async getChatThreadById(projectId, conversationId) {
    const project = findProject(projectId);
    const thread = project && findMockThread(projectId, conversationId);
    return project && thread ? projectChat(project, thread) : null;
  },
  async listProjectChatThreads(projectId) {
    return findProject(projectId) ? listMockThreads(projectId) : [];
  },
  async getWorkspaceChat() {
    return workspaceChat(latestMockThread(null));
  },
  async getWorkspaceChatThread(conversationId) {
    const thread = findMockThread(null, conversationId);
    return thread ? workspaceChat(thread) : null;
  },
  async saveChatToProject(messageId, projectId) {
    const project = findProject(projectId);
    if (!project) throw new Error("Project not found.");
    const title = savedAnswerTitle(messageId);
    const doc = addMockUpload(projectId, `${title}.md`, `# ${title}\n\nSaved from a chat answer.`);
    return { id: doc.id, title, projectId, projectName: project.name };
  },
  async listChatThreads() {
    return listMockThreads(null);
  },
  async listSettings(projectId, tab) {
    return tab === "personas" ? personaRows(projectId) : structuredClone(settingsOf(projectId)[tab]);
  },
  async addSkill(projectId, { gitUrl, scope }) {
    const name = gitUrl.replace(/\/+$/, "").split("/").pop()!.replace(/\.git$/, "");
    const skills = settingsOf(projectId).skills;
    if (skills.some((s) => s.scope === scope && s.name === name)) throw new Error(`A ${scope} skill named ${name} already exists.`);
    const row: SettingItem = { id: `${scope}-${name}`, name, description: `Added from ${gitUrl.replace(/^https:\/\//, "")}`, scope, enabled: true };
    skills.push(row);
    return { ...row };
  },
  async setSkillEnabled(projectId, skillId, enabled) {
    const row = settingsOf(projectId).skills.find((s) => s.id === skillId);
    if (!row) throw new Error(`Unknown skill ${skillId}`);
    row.enabled = enabled;
    return { ...row };
  },
  async setRepoToken(projectId) {
    if (!findProject(projectId)) throw new Error("Project not found.");
    withToken.add(projectId);
    return { repoTokenSet: true };
  },
  async clearRepoToken(projectId) {
    if (!findProject(projectId)) throw new Error("Project not found.");
    withToken.delete(projectId);
    return { repoTokenSet: false };
  },
  async getProjectUsage(projectId) {
    if (!findProject(projectId)) return null;
    // mock data: fixed sample numbers, the real counts come from the backend
    const run = (runId: string, calls: number, k: number) => ({ runId, calls, inputTokens: k * 700, outputTokens: k * 300, totalTokens: k * 1000 });
    return {
      total: { calls: 14, inputTokens: 9800, outputTokens: 4200, totalTokens: 14_000 },
      bySource: [
        { source: "architect", calls: 4, inputTokens: 2800, outputTokens: 1200, totalTokens: 4000 },
        { source: "dev", calls: 3, inputTokens: 3500, outputTokens: 1500, totalTokens: 5000 },
        { source: "qa", calls: 2, inputTokens: 1400, outputTokens: 600, totalTokens: 2000 },
        { source: "review", calls: 2, inputTokens: 1400, outputTokens: 600, totalTokens: 2000 },
        { source: "chat", calls: 3, inputTokens: 700, outputTokens: 300, totalTokens: 1000 },
      ],
      runs: [run("run-143", 7, 9), run("run-142", 4, 4)],
    };
  },
  async getRunUsage() {
    return {
      total: { calls: 5, inputTokens: 500, outputTokens: 250, totalTokens: 750 },
      bySource: [
        { source: "architect", calls: 2, inputTokens: 200, outputTokens: 100, totalTokens: 300 },
        { source: "dev", calls: 1, inputTokens: 100, outputTokens: 50, totalTokens: 150 },
        { source: "qa", calls: 1, inputTokens: 100, outputTokens: 50, totalTokens: 150 },
        { source: "review", calls: 1, inputTokens: 100, outputTokens: 50, totalTokens: 150 },
      ],
    };
  },
};
