import type { FoundationKind } from '../contracts/services.js';
import type { DevOutput, PlanOutput, QaOutput, ReviewOutput } from '../pipeline/schemas.js';

// Mirrors frontend/src/lib/api/types.ts (RunStage, RunPlan, RunResult, RunDetail, RunSummary).
export type RunRole = 'architect' | 'dev' | 'qa' | 'review';
export type RunStatus = 'running' | 'waiting' | 'done' | 'failed' | 'cancelled';

export type RunStage = {
  label: string;
  state: 'done' | 'current' | 'gate' | 'pending';
  meta?: string;
  note?: { text: string; tone: 'good' | 'warn' | 'info' | 'bad' | 'muted' };
};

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

export type RunMode = 'sandbox' | 'text';
/** A command QA really ran in the sandbox. Output stays server side. */
export type QaCommand = { command: string; exitCode: number; timedOut: boolean };

export type RunResult = {
  minutes: number;
  sendBacks: number;
  files: { path: string; added: number; removed: number }[];
  qa: { headline: string; detail: string; /** sandbox mode only */ commands?: QaCommand[] };
  review: { headline: string; notes: string[] };
  graph: string[];
  /** Only after a successful push to a github.com repository. */
  branchUrl?: string;
  /** Filled by the API from the stored patch; never stored here. */
  patchAvailable?: boolean;
};

export type RunSummary = {
  id: string;
  projectId: string;
  projectName: string;
  request: string;
  status: 'running' | 'waiting' | 'done' | 'failed';
  stage: string;
  branch: string;
  startedAt: string;
};

export type RunDetail = {
  /** What Dev is doing right now (files written, commands run), while the run works. In memory only. */
  activity?: { at: string; text: string; path?: string; lines?: number }[];
  /** The model each stage uses now (see RunArtifacts.stageModels). */
  stageModels?: Record<string, string>;
  id: string;
  projectId: string;
  projectName: string;
  repoUrl: string;
  request: string;
  status: RunStatus;
  stage: string;
  branch: string;
  personaName: string;
  startedAt: string;
  startedBy: string;
  stages: RunStage[];
  /** True only after the sandbox build pushed forger/<run-id> for real. */
  branchPushed: boolean;
  /** Set once the build phase started; absent while planning and on seeded runs (treat as 'text'). */
  mode?: RunMode;
  notice?: string;
  /** The workflow before planning: its questions or draft while it waits for the founder. */
  foundation?: FoundationState;
  plan?: RunPlan;
  result?: RunResult;
};

/** QA's verdict after it was checked against the recorded commands. `unverified`: no test ran, so nothing is claimed. */
export type GroundedQa = { verdict: 'pass' | 'fail' | 'unverified'; headline: string; detail: string; issues: string[]; commands: QaCommand[] };

export type FoundationQuestion = { id: string; text: string; why: string };
/** One drawn screen: a self-contained, inert HTML document (see pipeline/mockup-html.ts). */
export type Mockup = { name: string; html: string };
export type FoundationDraft = {
  kind: FoundationKind;
  title: string;
  content: string;
  /** Design only: the screens, drawn from the approved style guide, for the founder to look at before approving. */
  screens?: Mockup[];
  /** Design only: the bundled design skills that guided this draft. */
  skills?: string[];
  /** Design only: the screens could not be drawn this time; sending the draft back tries again. */
  screensFailed?: boolean;
  /** Authenticity only: the pass rules, computed by the pipeline from the scores (not from the model's words). */
  gate?: AuthGate;
};
/** The Authenticity pass rules 1 to 4; rule 5 (the signature) is the founder approving the draft. */
export type AuthGate = {
  passed: boolean;
  average: number;
  rules: { n: number; text: string; ok: boolean }[];
  /** The dimensions that block a pass, lowest first. */
  failing: { id: number; name: string; score: number }[];
  dimensions: { id: number; name: string; lens: string; score: number; summary: string }[];
};
/** Where the Business, Authenticity and Design workflow of a run stands. Lives in the run's artifacts. */
export type FoundationState = {
  /** What this run (re)writes, in order. */
  kinds: FoundationKind[];
  interview: boolean;
  /** Why these stages (or none) were chosen. */
  reason: string;
  step: 'interview' | FoundationKind | 'done';
  /** Interview rounds used so far (each round is a set of questions the founder answered). */
  rounds: number;
  /** Follow-up rounds the Authenticity gate asked for (at most one). */
  followUps?: number;
  /** The interview agent's own confidence (0 to 100) after its latest round; it stops asking at 90 or when the founder continues. */
  confidence?: number;
  /** What the interview agent understands so far and what is still unclear. */
  understood?: string;
  /** Waiting on the founder: `answers` (questions below) or `review` (the draft below). */
  gate?: 'answers' | 'review';
  questions?: FoundationQuestion[];
  /** Every question answered so far. */
  qa: { question: string; answer: string }[];
  draft?: FoundationDraft;
  /** Approved in this run. */
  approved: FoundationKind[];
  /** The founder's reason for sending a draft back. */
  feedback?: string;
};

/** Stage outputs kept on the run (model output, bounded by the pipeline schemas). Seeded runs have none. */
/** The stages that have their own model choice. */
export const MODEL_STAGES = ['interview', 'research', 'business', 'authenticity', 'design', 'architect', 'dev', 'qa', 'review'] as const;
export type ModelStage = (typeof MODEL_STAGES)[number];

export type RunArtifacts = {
  /** Per stage model choices made on the run page; a stage without one uses the run's model for its role. */
  stageModels?: Partial<Record<ModelStage, string>>;
  personaId?: string;
  /** The run was started with the interview-based persona choice: it interviews the founder and rewrites the Authenticity document and persona, whatever triage says. */
  interviewPersona?: boolean;
  plan?: PlanOutput;
  patch?: DevOutput;
  qa?: QaOutput;
  review?: ReviewOutput;
  /** Chosen when the build phase starts. */
  mode?: RunMode;
  /** The `Sandbox unavailable: ...` notice of a text-mode fallback, kept to the end of the run. */
  fallbackNotice?: string;
  /** Sandbox mode: Dev's summary, the real numstat and the grounded QA verdict (the model's own words are not the artifact). */
  sandbox?: { summary: string; files: { path: string; added: number; removed: number }[]; qa?: GroundedQa };
  /** The real `git diff` (max 2 MB). Served by GET /runs/:id/patch. */
  patchText?: string;
  patchTruncated?: boolean;
  branchPushed?: boolean;
  /** Active work time (model calls), not time spent waiting at the gate. */
  workMs: number;
  /** Which stage sent work back to Dev, in order. */
  senders: ('QA' | 'Review' | 'Standards')[];
  /** Artifact kinds saved to the knowledge graph so far. */
  graphSaved: string[];
  /** The Business, Authenticity and Design workflow that runs before the Architect (absent on runs from before it existed). */
  foundation?: FoundationState;
};
