import { Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, sql } from 'drizzle-orm';
import type { UsageEntry, UsageRecorder } from '../contracts/services.js';
import type { Database } from '../database/database.js';
import { tokenUsage } from './usage.schema.js';

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  calls: number;
}
export interface UsageBySource extends UsageTotals {
  source: string;
}
export interface UsageByRun extends UsageTotals {
  runId: string;
}
export interface UsageReport {
  total: UsageTotals;
  /** Per agent (architect, dev, qa, review) and chat. */
  bySource: UsageBySource[];
}
export interface ProjectUsageReport extends UsageReport {
  /** One entry per run (one prompt), newest run first. */
  runs: UsageByRun[];
}

const SUMS = {
  inputTokens: sql<number>`coalesce(sum(${tokenUsage.inputTokens}), 0)::int`,
  outputTokens: sql<number>`coalesce(sum(${tokenUsage.outputTokens}), 0)::int`,
  totalTokens: sql<number>`coalesce(sum(${tokenUsage.totalTokens}), 0)::int`,
  calls: sql<number>`count(*)::int`,
};
const SOURCE_ORDER = ['foundation', 'architect', 'dev', 'qa', 'review', 'chat'];
const ZERO: UsageTotals = { inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0 };

const total = (rows: UsageTotals[]): UsageTotals =>
  rows.reduce((a, r) => ({ inputTokens: a.inputTokens + r.inputTokens, outputTokens: a.outputTokens + r.outputTokens, totalTokens: a.totalTokens + r.totalTokens, calls: a.calls + r.calls }), ZERO);

@Injectable()
export class UsageService implements UsageRecorder {
  private readonly logger = new Logger(UsageService.name);

  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Never throws: counting tokens must not fail a run or a chat reply. */
  async record(entry: UsageEntry): Promise<void> {
    try {
      const clean = (n: number) => (Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 2_000_000_000) : 0);
      await this.db.insert(tokenUsage).values({
        teamId: entry.teamId,
        projectId: entry.projectId,
        runId: entry.runId ?? null,
        source: entry.source,
        model: entry.model,
        inputTokens: clean(entry.inputTokens),
        outputTokens: clean(entry.outputTokens),
        totalTokens: clean(entry.totalTokens),
      });
    } catch (error) {
      this.logger.warn(`Token usage not recorded: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async bySource(where: ReturnType<typeof and>): Promise<UsageBySource[]> {
    const rows = await this.db.select({ source: tokenUsage.source, ...SUMS }).from(tokenUsage).where(where).groupBy(tokenUsage.source);
    return rows.sort((a, b) => SOURCE_ORDER.indexOf(a.source) - SOURCE_ORDER.indexOf(b.source));
  }

  /** What one run (one prompt) used, per agent. */
  async forRun(teamId: string, runId: string): Promise<UsageReport> {
    const bySource = await this.bySource(and(eq(tokenUsage.teamId, teamId), eq(tokenUsage.runId, runId)));
    return { total: total(bySource), bySource };
  }

  /** Everything a project used: per agent, and per run. Project-scoped chat counts too. */
  async forProject(teamId: string, projectId: string): Promise<ProjectUsageReport> {
    const where = and(eq(tokenUsage.teamId, teamId), eq(tokenUsage.projectId, projectId));
    const bySource = await this.bySource(where);
    const perRun = await this.db
      .select({ runId: tokenUsage.runId, ...SUMS })
      .from(tokenUsage)
      .where(and(where, sql`${tokenUsage.runId} is not null`))
      .groupBy(tokenUsage.runId);
    const runs = perRun.map((r) => ({ ...r, runId: r.runId! })).sort((a, b) => b.runId.localeCompare(a.runId, undefined, { numeric: true }));
    return { total: total(bySource), bySource, runs };
  }
}
