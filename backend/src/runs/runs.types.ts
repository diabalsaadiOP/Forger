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
  notice?: string;
  plan?: RunPlan;
  result?: RunResult;
};
