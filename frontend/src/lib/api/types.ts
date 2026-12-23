// Shapes follow docs/mvp-plan.md. Times are ISO strings.
export type Session = {
  user: { name: string; role: "owner" | "member" };
  team: { id: string; name: string };
};

export type Project = {
  id: string;
  name: string;
  repoUrl: string; // "local:<id>" for a project without a GitHub repository
  localPath?: string; // the local git folder of such a project
  persona: { id: string; name: string }; // id "" and name "Not set yet" when the project has no persona
  skillCount: number;
  mcpCount: number;
  status: "idle" | "running" | "waiting";
  activeStage?: string; // set while running
  waitingCount?: number; // set while waiting for approval
  lastRun?: { request: string; startedAt: string };
  repoTokenSet?: boolean; // an encrypted repo token is stored; the token itself is never returned
};

export type RunSummary = {
  id: string;
  projectId: string;
  projectName: string;
  request: string;
  status: "running" | "waiting" | "done" | "failed";
  stage: string;
  branch: string;
  startedAt: string;
};

export type RunRole = "architect" | "dev" | "qa" | "review";

export type Persona = { id: string; name: string; summary: string };
export type ModelOption = { id: string; label: string };

export type RoleSetup = {
  role: RunRole;
  label: string;
  models: ModelOption[];
  defaultModelId: string;
  pinnedSkills: string[];
  gate?: string; // approval gate shown after this role
};

/** Everything the New run screen needs for one project. */
export type RunSetup = {
  project: Project;
  repo: string;
  baseBranch: string;
  nextBranch: string;
  personas: Persona[];
  roles: RoleSetup[];
  tools: {
    skills: { total: number; team: number; project: number };
    mcpServers: string[];
    needsApproval: string[];
  };
  similarRuns: { project: string; title: string; ref?: string }[];
  /** The approved Business, Authenticity and Design documents the project already has. */
  foundation?: { documents: { kind: FoundationKind; version: number }[]; research?: { available: boolean } };
};

export type StartRunInput = { request: string; personaId?: string; /* omitted: the project's persona, or none */ models: Record<RunRole, string> };

export type RunStage = {
  label: string;
  state: "done" | "current" | "gate" | "pending";
  meta?: string;
  note?: { text: string; tone: "good" | "warn" | "info" | "bad" | "muted" };
};

/** Plan text uses `backticks` for code spans. */
export type RunPlan = {
  model: string;
  tokens: string;
  personaCheck: string;
  approach: string;
  changes: string[];
  decision?: { title: string; text: string };
  promptLayers: { label: string; kind: string }[];
  toolCalls: string[];
  toolCallTotal: number;
};

export type RunResult = {
  minutes: number;
  sendBacks: number;
  files: { path: string; added: number; removed: number }[];
  qa: { headline: string; detail: string; commands?: { command: string; exitCode: number; timedOut: boolean }[] }; // commands: sandbox mode only
  review: { headline: string; notes: string[] };
  graph: string[];
  branchUrl?: string; // only after a successful push to a github.com repository
  patchAvailable?: boolean; // true when GET /api/runs/:id/patch answers 200
};

export type FoundationKind = "business" | "authenticity" | "design" | "research";
/** One drawn screen of a Design draft or an approved Design document: self-contained html, shown only inside a sandboxed iframe. */
export type MockupScreen = { name: string; html: string };
export type FoundationQuestion = { id: string; text: string; why: string };
/** The authenticity check: pass rules 1..4 and the average are computed by the server. Scores are 0 generic, 1 assumed, 2 evidenced. */
export type AuthGate = {
  passed: boolean;
  average: number;
  rules: { n: number; text: string; ok: boolean }[];
  failing: { id: number; name: string; score: number }[]; // weakest first
  dimensions: { id: number; name: string; lens: string; score: number; summary: string }[];
};
export type FoundationDraft = { kind: FoundationKind; title: string; content: string /* markdown */; gate?: AuthGate /* authenticity only */; screens?: MockupScreen[]; screensFailed?: boolean /* design only */; skills?: string[] /* design only: the bundled design skills that guided it */ };
/** The workflow before the Architect: Interview, then Business, Authenticity and Design, each ending at a founder gate. Absent on older runs. */
export type FoundationState = {
  kinds: FoundationKind[]; // what this run (re)writes; empty: nothing needed
  interview: boolean;
  reason: string;
  step: "interview" | FoundationKind | "done";
  rounds: number;
  gate?: "answers" | "review"; // set while the run waits for the founder
  questions?: FoundationQuestion[]; // when gate === "answers"
  qa: { question: string; answer: string }[];
  draft?: FoundationDraft; // when gate === "review"
  approved: FoundationKind[];
  feedback?: string;
  /** The interview: how sure Forger is (0..100), what it understood so far, and how many follow-up rounds it asked. `rounds` counts interview rounds. */
  confidence?: number;
  understood?: string;
  followUps?: number;
};

export type ProjectDoc = {
  id: number;
  kind: "upload" | FoundationKind;
  title: string;
  status: "approved" | "none";
  version: number;
  chars: number;
  updatedAt: string;
  content?: string; // only from getDocument
  screenCount?: number; // design documents, in the list
  screens?: MockupScreen[]; // design documents, from getDocument only
};

export type RunDetail = {
  activity?: { at: string; text: string; path?: string; lines?: number }[]; // what Dev is doing right now, while the run works
  id: string;
  projectId: string;
  projectName: string;
  repoUrl: string;
  request: string;
  status: "running" | "waiting" | "done" | "failed" | "cancelled";
  stage: string;
  branch: string;
  personaName: string;
  startedAt: string;
  startedBy: string;
  stages: RunStage[];
  notice?: string;
  plan?: RunPlan;
  result?: RunResult; // set when done
  branchPushed?: boolean; // false: nothing was pushed to Git, the patch is a proposal. Undefined for seeded and mock runs.
  foundation?: FoundationState; // absent on runs from before the foundation workflow
  mode?: "sandbox" | "text"; // set once the build started; absent for seeded and mock runs (read as text)
  stageModels?: Record<string, string>; // the model each stage uses now, by stage key (see lib/stage-nav.ts)
};

/** The live preview of a project's app, run on this machine (local-folder projects only). */
export type PreviewState = {
  status: "stopped" | "installing" | "starting" | "running" | "failed";
  kind?: "web" | "expo";
  url?: string; // the app, to show in a frame
  expoUrl?: string; // Expo Go opens this, and expoQr is the same as a QR code image (data URL)
  expoQr?: string;
  commands?: string[]; // what runs, shown before it does
  error?: string;
  logs: string[];
};

/** A quick edit made live from the chat: the model changes files in the project folder while the app reloads. */
export type LiveEvent =
  | { type: "status"; text: string }
  | { type: "file"; path: string; isNew: boolean; added: number; removed: number; diff: string }
  | { type: "check"; ok: boolean; text: string; issues?: string[] }
  | { type: "commit"; sha: string; message: string };
export type LiveOutcome = "committed" | "too_big" | "unclear" | "rejected" | "nochange" | "undone" | "failed";
export type LiveJob = {
  id: string;
  message: string;
  status: "running" | "done";
  outcome?: LiveOutcome;
  summary?: string; // what it did, or why it did not
  commit?: { sha: string; short: string };
  events: LiveEvent[];
  startedAt: string;
};

export type ToolCall = { name: string; input: string; result: string };

/**
 * Where part of an answer came from. The server computes the list from what its tools returned (the model cannot add or edit one);
 * `n` is the number the text cites as [n]. `href` is an internal path or absent. Mirrors ChatSource in backend/src/chat/chat-sources.ts.
 */
// shortcut: "web" is reserved for web research, which is not built yet
export type ChatSource = {
  n: number;
  kind: "run" | "decision" | "artifact" | "project" | "web" | "conversation";
  id: string;
  title: string;
  summary?: string;
  url?: string; // web sources: an http(s) address, never an internal href
  projectId?: string;
  projectName?: string;
  href?: string;
  /** false: the model consulted it but did not cite it in the answer. */
  cited: boolean;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  speaker?: string; // assistant only, e.g. "Architect · Claude Sonnet"
  toolCalls?: ToolCall[];
  sources?: (ChatSource | string)[]; // strings: messages stored before sources were structured
};

/** Everything the project chat screen needs: history plus the picker options. */
export type ChatThread = {
  webSearch?: { available: boolean };
  project: Project;
  title: string;
  roles: { role: RunRole; label: string }[];
  models: ModelOption[];
  defaultRole: RunRole;
  defaultModelId: string;
  toolsLine: string;
  messages: ChatMessage[];
};

/** The chat that is not tied to a project (`/chat`). */
export type WorkspaceChatThread = {
  webSearch?: { available: boolean };
  title: string;
  models: ModelOption[];
  defaultModelId: string;
  messages: ChatMessage[];
  /** For the scope select. */
  projects: { id: string; name: string }[];
  toolsLine: string;
};

/** One earlier conversation in a chat history list (newest first from the API). */
export type ThreadSummary = { id: string; title: string; updatedAt: string; messageCount: number; projectId: string | null };

export type SettingsTab = "skills" | "mcp" | "personas" | "roles" | "models";
export type Scope = "team" | "project";

/** One row of a settings table. `enabled` is only set where the row can be switched on or off. */
export type SettingItem = {
  id: string;
  name: string;
  description: string;
  scope: Scope;
  detail?: string; // tab-specific column: pinned role, transport, voice, model, provider
  enabled?: boolean;
};

export type CreateProjectInput = { name: string; repoUrl?: string /* omitted: a local git folder is created */; personaId?: string };
export type PersonaInput = { name: string; summary: string };
export type AddPersonaInput = PersonaInput & { scope: Scope };
export type AddSkillInput = { gitUrl: string; scope: Scope };

/** Tokens the models used. Counted per successful model call, so a failed call is not in them: a floor, not a bill. */
export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  calls: number;
}
/** Per agent: architect, dev, qa, review, and chat. */
export interface UsageBySource extends UsageTotals {
  source: string;
}
export interface UsageReport {
  total: UsageTotals;
  bySource: UsageBySource[];
}
export interface ProjectUsageReport extends UsageReport {
  /** One entry per run (one prompt), newest first. */
  runs: (UsageTotals & { runId: string })[];
}

export interface ForgerApi {
  getSession(): Promise<Session>;
  listProjects(): Promise<Project[]>;
  getProject(projectId: string): Promise<Project | null>;
  createProject(input: CreateProjectInput): Promise<Project>;
  /** Cancels the project's runs in progress and removes it with everything that belongs to it. */
  deleteProject(projectId: string): Promise<void>;
  listPersonas(): Promise<Persona[]>;
  listRecentRuns(): Promise<RunSummary[]>;
  getRunSetup(projectId: string): Promise<RunSetup | null>;
  startRun(projectId: string, input: StartRunInput): Promise<{ runId: string }>;
  getRun(runId: string): Promise<RunDetail | null>;
  approveRun(runId: string, note?: string): Promise<RunDetail>;
  rejectRun(runId: string, reason: string): Promise<RunDetail>;
  cancelRun(runId: string): Promise<RunDetail>;
  getChat(projectId: string): Promise<ChatThread | null>;
  getWorkspaceChat(): Promise<WorkspaceChatThread>;
  /** Workspace conversations, newest first. */
  listChatThreads(): Promise<ThreadSummary[]>;
  /** One earlier workspace conversation; null when unknown. */
  getWorkspaceChatThread(conversationId: string): Promise<WorkspaceChatThread | null>;
  listProjectChatThreads(projectId: string): Promise<ThreadSummary[]>;
  getChatThreadById(projectId: string, conversationId: string): Promise<ChatThread | null>;
  listSettings(projectId: string, tab: SettingsTab): Promise<SettingItem[]>;
  addSkill(projectId: string, input: AddSkillInput): Promise<SettingItem>;
  /** `description` of the returned row holds the summary. */
  addPersona(projectId: string, input: AddPersonaInput): Promise<SettingItem>;
  updatePersona(projectId: string, personaId: string, input: PersonaInput): Promise<SettingItem>;
  /** A project that used it simply has no persona afterwards. */
  removePersona(projectId: string, personaId: string): Promise<void>;
  setSkillEnabled(projectId: string, skillId: string, enabled: boolean): Promise<SettingItem>;
  setRepoToken(projectId: string, token: string): Promise<{ repoTokenSet: true }>;
  clearRepoToken(projectId: string): Promise<{ repoTokenSet: false }>;
  getProjectUsage(projectId: string): Promise<ProjectUsageReport | null>;
  getRunUsage(runId: string): Promise<UsageReport>;
  /** Oldest first, without content. */
  listDocuments(projectId: string): Promise<ProjectDoc[]>;
  getDocument(projectId: string, docId: number): Promise<ProjectDoc | null>;
  /** Rejects with the server's message (type, size, count limits). */
  uploadDocument(projectId: string, input: { name: string; contentBase64: string }): Promise<ProjectDoc>;
  /** Uploads only: a foundation document is refused. */
  deleteDocument(projectId: string, docId: number): Promise<void>;
  /** A question left out is recorded as "I don't know". */
  answerRun(runId: string, answers: { id: string; text: string }[], done?: boolean): Promise<RunDetail>;
  /** Continues a failed or cancelled run where it stopped; 409 for any other status. */
  resumeRun(runId: string): Promise<RunDetail>;
  /** The live preview (local-folder projects): its state, start it, stop it. Start and stop reject with the server's message (409 for a GitHub project). */
  listLiveEdits(projectId: string): Promise<LiveJob[]>;
  /** Rejects with the server's message (409: uncommitted changes in the folder, or another edit running). */
  startLiveEdit(projectId: string, message: string, modelId?: string): Promise<LiveJob>;
  undoLiveEdit(projectId: string, editId: string): Promise<LiveJob>;
  getPreview(projectId: string): Promise<PreviewState>;
  startPreview(projectId: string): Promise<PreviewState>;
  stopPreview(projectId: string): Promise<PreviewState>;
  /** Chooses the model of one stage; it applies the next time that stage runs. 409 for a finished run. */
  setRunStageModel(runId: string, stage: string, model: string): Promise<RunDetail>;
  /** Saves one assistant answer (with its sources) to a project. Nothing is saved without this call. */
  saveChatToProject(messageId: string, projectId: string): Promise<{ id: string | number; title: string; projectId: string; projectName: string }>;
}
