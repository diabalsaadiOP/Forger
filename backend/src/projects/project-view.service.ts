import { Inject, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { SETTINGS_READER, type ProjectRecord, type ProjectView, type ProjectViewReader, type SettingsReader } from '../contracts/services.js';
import type { Database } from '../database/database.js';
import { runs } from '../runs/runs.schema.js';
import { projects } from './projects.schema.js';
import { LocalReposService } from './local-repos.service.js';
import { ProjectsService } from './projects.service.js';

/** Builds the frontend `Project` view. Provided to others as PROJECT_VIEW. */
@Injectable()
export class ProjectViewService implements ProjectViewReader {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly projects: ProjectsService,
    @Inject(SETTINGS_READER) private readonly settings: SettingsReader,
    private readonly localRepos: LocalReposService,
  ) {}

  async get(teamId: string, id: string): Promise<ProjectView | null> {
    const project = await this.projects.findById(teamId, id);
    return project ? this.build(teamId, project) : null;
  }

  async list(teamId: string): Promise<ProjectView[]> {
    const all = await this.projects.list(teamId);
    return Promise.all(all.map((p) => this.build(teamId, p)));
  }

  private async build(teamId: string, p: ProjectRecord): Promise<ProjectView> {
    const [counts, personas, active, last, [tokenRow]] = await Promise.all([
      this.settings.counts(teamId, p.id),
      this.settings.personas(teamId, p.id),
      this.db
        .select({ status: runs.status, stage: runs.stage })
        .from(runs)
        .where(and(eq(runs.teamId, teamId), eq(runs.projectId, p.id), inArray(runs.status, ['running', 'waiting'])))
        .orderBy(desc(runs.startedAt)),
      this.db
        .select({ request: runs.request, startedAt: runs.startedAt })
        .from(runs)
        .where(and(eq(runs.teamId, teamId), eq(runs.projectId, p.id)))
        .orderBy(desc(runs.startedAt))
        .limit(1),
      this.db
        .select({ set: sql<boolean>`${projects.repoTokenEncrypted} is not null` })
        .from(projects)
        .where(and(eq(projects.teamId, teamId), eq(projects.id, p.id))),
    ]);
    const running = active.find((r) => r.status === 'running');
    const waiting = active.filter((r) => r.status === 'waiting').length;
    const view: ProjectView = {
      id: p.id,
      name: p.name,
      repoUrl: p.repoUrl,
      persona: personas.some((x) => x.id === p.personaId) ? { id: p.personaId, name: personas.find((x) => x.id === p.personaId)!.name } : { id: '', name: 'Not set yet' }, // a missing or deleted persona is shown as none
      skillCount: counts.skills,
      mcpCount: counts.mcpServers,
      status: running ? 'running' : waiting > 0 ? 'waiting' : 'idle',
      repoTokenSet: tokenRow?.set ?? false,
    };
    const localPath = this.localRepos.pathOf(p.repoUrl);
    if (localPath) view.localPath = localPath;
    if (running) view.activeStage = running.stage;
    else if (waiting > 0) view.waitingCount = waiting;
    if (last[0]) view.lastRun = { request: last[0].request, startedAt: last[0].startedAt.toISOString() };
    return view;
  }
}
