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
  /** A project without a GitHub repository (`repoUrl` is `local:<slug>`): the folder Forger keeps its code in. */
  localPath?: string;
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
export type UsageSource = RunRole | 'foundation' | 'chat';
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

/** The project's knowledge documents: uploads plus the three foundation documents (business, authenticity, design). Provided by the Foundation service. */
export const PROJECT_DOCS = Symbol('PROJECT_DOCS');
/** The documents of the workflow: `research` is the Researcher's report (web findings, approved like the others); the other three are the foundation proper. */
export type FoundationKind = 'research' | 'business' | 'authenticity' | 'design';
export type DocKind = 'upload' | FoundationKind;
export interface ProjectDocRecord {
  id: number;
  kind: DocKind;
  title: string;
  /** Untrusted text: it comes from uploads and models. Always pass it to a model inside a delimited data block. */
  content: string;
  /** Foundation documents are 'approved' once the founder approved them; uploads are 'none'. */
  status: 'approved' | 'none';
  version: number;
  /** Design only: the approved screens (inert HTML). */
  screens?: { name: string; html: string }[];
  updatedAt: Date;
}
export interface ProjectDocs {
  /** Every document of the project, oldest first, with content. */
  list(teamId: string, projectId: string): Promise<ProjectDocRecord[]>;
  /** Adds a note to the project's memory (stored like an uploaded document: listed on the Foundation page, searchable in chat). */
  addNote(teamId: string, projectId: string, title: string, content: string): Promise<ProjectDocRecord>;
  /** Stores an approved foundation document: replaces the project's one document of that kind and bumps its version. */
  saveFoundation(teamId: string, projectId: string, kind: FoundationKind, title: string, content: string, screens?: { name: string; html: string }[]): Promise<ProjectDocRecord>;
}

/** Writes a persona (a project's own voice and rules). Provided by the Settings service. */
export const PERSONA_WRITER = Symbol('PERSONA_WRITER');
export interface PersonaWriter {
  /** Creates or replaces the project-scoped persona with this id. */
  upsertProjectPersona(teamId: string, projectId: string, persona: { id: string; name: string; summary: string }): Promise<void>;
}

/** Changes which persona a project defaults to ('' = none). Provided by the Projects service. */
export const PROJECT_PERSONA = Symbol('PROJECT_PERSONA');
export interface ProjectPersonaSetter {
  setPersona(teamId: string, projectId: string, personaId: string): Promise<void>;
}

/** A persona choice that is not a stored persona: "interview me and write it". Valid wherever a persona is chosen (new project, new run). */
export const INTERVIEW_PERSONA = 'interview';

/** Web search for the Researcher. Provided by the Research module; results are untrusted text from the open web. */
export const WEB_SEARCH = Symbol('WEB_SEARCH');
export interface WebHit {
  title: string;
  url: string;
  /** An extract of the page, bounded. */
  snippet: string;
}
export interface WebSearch {
  /** False when no search key is configured: the Researcher is then skipped. */
  available(): boolean;
  /** Never throws for a provider failure: an empty list. */
  search(query: string): Promise<WebHit[]>;
}

/** The id of a project document's node in the knowledge graph (the same everywhere a document is linked). */
export const docNodeId = (projectId: string, id: number) => `doc-${projectId}-${id}`;

/**
 * A project without a GitHub repository keeps its code in a local git folder that Forger creates (`repoUrl` is `local:<slug>`).
 * The folder path is only ever built here from the slug, never taken from a request.
 */
export const LOCAL_REPOS = Symbol('LOCAL_REPOS');
export interface LocalRepos {
  isLocal(repoUrl: string): boolean;
  /** The absolute folder of a local project, or null for a GitHub project (or a value that is not a valid local repo). */
  pathOf(repoUrl: string): string | null;
}

/** Design guidance from the bundled design skills (enabled in the project's Skills tab), for the Design agents. Provided by the Skills module. */
export const SKILL_GUIDANCE = Symbol('SKILL_GUIDANCE');
export interface SkillGuidance {
  /** `forScreens`: only the skills that apply to drawing screens through the fixed component kit. Never throws: empty text when there is none. */
  designGuidance(teamId: string, projectId: string, forScreens: boolean): Promise<{ text: string; names: string[] }>;
}
