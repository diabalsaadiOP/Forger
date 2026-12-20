// Cross-service contracts. Services never import each other's classes: they inject these tokens.
// Rules: the providing module is @Global(), registers `{ provide: TOKEN, useExisting: ThatService }`
// and exports TOKEN. The graph of implementations must stay acyclic:
//   ProjectsService (leaf, DB only) <- SettingsService <- project view / run setup / chat.
// Shapes mirror frontend/src/lib/api/types.ts; keep them in sync with it.

export type RunRole = 'architect' | 'dev' | 'qa' | 'review';

/** Lean project row. Provided by the Projects service (a leaf: it injects no other service). */
export const PROJECT_LOOKUP = Symbol('PROJECT_LOOKUP');
export interface ProjectRecord {
  id: string;
  name: string;
  repoUrl: string;
  personaId: string;
}
export interface ProjectLookup {
  findById(teamId: string, id: string): Promise<ProjectRecord | null>;
  list(teamId: string): Promise<ProjectRecord[]>;
}

/** The frontend `Project` view (counts, status, last run). Provided by the Projects service. */
export const PROJECT_VIEW = Symbol('PROJECT_VIEW');
export interface ProjectView {
  id: string;
  name: string;
  repoUrl: string;
  persona: { id: string; name: string };
  skillCount: number;
  mcpCount: number;
  status: 'idle' | 'running' | 'waiting';
  activeStage?: string;
  waitingCount?: number;
  lastRun?: { request: string; startedAt: string };
  /** True when an encrypted repo token is stored. The token itself is never exposed. */
  repoTokenSet: boolean;
}
export interface ProjectViewReader {
  get(teamId: string, id: string): Promise<ProjectView | null>;
}

/** The decrypted repo token, for server-side use only (pushing the run branch). Never log, return or prompt with it. */
export const REPO_CREDENTIALS = Symbol('REPO_CREDENTIALS');
export interface RepoCredentials {
  /** null when none is stored, the project is unknown, or it cannot be decrypted. */
  getToken(teamId: string, projectId: string): Promise<string | null>;
}

/** Effective settings (project rows override team rows of the same name; disabled rows are ignored). Provided by the Settings service. */
export const SETTINGS_READER = Symbol('SETTINGS_READER');
export interface ModelOption {
  id: string;
  label: string;
}
export interface RoleSetup {
  role: RunRole;
  label: string;
  models: ModelOption[];
  defaultModelId: string;
  pinnedSkills: string[];
  gate?: string;
}
export interface SettingsReader {
  counts(teamId: string, projectId: string): Promise<{ skills: number; mcpServers: number }>;
  runTools(
    teamId: string,
    projectId: string,
  ): Promise<{
    skills: { total: number; team: number; project: number };
    mcpServers: string[];
    needsApproval: string[];
  }>;
  personas(teamId: string, projectId: string): Promise<{ id: string; name: string; summary: string }[]>;
  roleSetups(teamId: string, projectId: string): Promise<RoleSetup[]>;
  models(teamId: string, projectId: string): Promise<ModelOption[]>;
}

/** Records the tokens a model call used. Provided by the Usage service; best effort: it never throws. */
export const USAGE_RECORDER = Symbol('USAGE_RECORDER');
export type UsageSource = RunRole | 'chat';
export interface UsageEntry {
  teamId: string;
  projectId: string | null;
  runId?: string | null;
  source: UsageSource;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}
export interface UsageRecorder {
  record(entry: UsageEntry): Promise<void>;
}
