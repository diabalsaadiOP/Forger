import { Injectable } from '@nestjs/common';

export interface ActivityEntry {
  at: string;
  /** A short line for the run page: "Wrote client/src/App.jsx (120 lines)" or "Ran npm test". */
  text: string;
  path?: string;
  lines?: number;
}

const MAX_PER_RUN = 60;
const MAX_RUNS = 40;

/**
 * What the agents are doing right now in a run, kept in memory only: the run page shows it while Dev works, so the changes can be followed
 * as they happen instead of appearing at the end. It is not a record (a restart clears it); the real diff is stored with the run.
 */
@Injectable()
export class RunActivity {
  private readonly byRun = new Map<string, ActivityEntry[]>();

  record(runId: string, e: Omit<ActivityEntry, 'at'>): void {
    const list = this.byRun.get(runId) ?? [];
    list.push({ at: new Date().toISOString(), ...e });
    if (list.length > MAX_PER_RUN) list.splice(0, list.length - MAX_PER_RUN);
    this.byRun.set(runId, list);
    if (this.byRun.size > MAX_RUNS) this.byRun.delete(this.byRun.keys().next().value as string); // the oldest run's feed goes first
  }

  list(runId: string): ActivityEntry[] {
    return [...(this.byRun.get(runId) ?? [])];
  }

  clear(runId: string): void {
    this.byRun.delete(runId);
  }
}
