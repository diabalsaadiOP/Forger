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

export type RunResult = {
  minutes: number;
  sendBacks: number;
  files: { path: string; added: number; removed: number }[];
  qa: { headline: string; detail: string };
  review: { headline: string; notes: string[] };
  graph: string[];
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
  /** Always false for now. shortcut: becomes true when the sandbox pushes forger/<run-id> (M5). */
  branchPushed: boolean;
  notice?: string;
  plan?: RunPlan;
  result?: RunResult;
};

/** Stage outputs kept on the run (model output, bounded by the pipeline schemas). Seeded runs have none. */
export type RunArtifacts = {
  personaId?: string;
  plan?: PlanOutput;
  patch?: DevOutput;
  qa?: QaOutput;
  review?: ReviewOutput;
  /** Active work time (model calls), not time spent waiting at the gate. */
  workMs: number;
  /** Which stage sent work back to Dev, in order. */
  senders: ('QA' | 'Review')[];
  /** Artifact kinds saved to the knowledge graph so far. */
  graphSaved: string[];
};
