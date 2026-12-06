// Shapes follow docs/mvp-plan.md. Times are ISO strings.
export type Session = {
  user: { name: string; role: "owner" | "member" };
  team: { id: string; name: string };
};

export type Project = {
  id: string;
  name: string;
  repoUrl: string;
  persona: { id: string; name: string };
  skillCount: number;
  mcpCount: number;
  status: "idle" | "running" | "waiting";
  activeStage?: string; // set while running
  waitingCount?: number; // set while waiting for approval
  lastRun?: { request: string; startedAt: string };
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

export interface ForgerApi {
  getSession(): Promise<Session>;
  listProjects(): Promise<Project[]>;
  listRecentRuns(): Promise<RunSummary[]>;
}
