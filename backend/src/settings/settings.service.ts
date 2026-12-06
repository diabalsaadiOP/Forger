import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { PROJECT_LOOKUP, type ModelOption, type ProjectLookup, type RoleSetup, type RunRole, type SettingsReader } from '../contracts/services.js';
import type { Database } from '../database/database.js';
import { CurrentTeam } from '../session/current-team.js';
import { parseGitUrl } from './git-url.js';
import { effective } from './resolve-overrides.js';
import { settingsItems, type SettingsRow } from './settings.schema.js';
import type { AddSkill, Tab } from './settings.schemas.js';

/** Mirrors `SettingItem` in frontend/src/lib/api/types.ts. */
export type SettingItemDto = { id: string; name: string; description: string; scope: 'team' | 'project'; detail?: string; enabled?: boolean };

const ROLE_ORDER: RunRole[] = ['architect', 'dev', 'qa', 'review'];

const toDto = (r: SettingsRow): SettingItemDto => ({
  id: r.id,
  name: r.name,
  description: r.description,
  scope: r.projectId === null ? 'team' : 'project',
  ...(r.detail !== null && { detail: r.detail }),
  ...(r.enabled !== null && { enabled: r.enabled }),
});

const stringList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const modelList = (v: unknown): ModelOption[] =>
  Array.isArray(v)
    ? v.filter((m): m is ModelOption => !!m && typeof m.id === 'string' && typeof m.label === 'string').map((m) => ({ id: m.id, label: m.label }))
    : [];

@Injectable()
export class SettingsService implements SettingsReader {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    @Inject(PROJECT_LOOKUP) private readonly projects: ProjectLookup,
    private readonly currentTeam: CurrentTeam,
  ) {}

  // ---- HTTP side ----

  async list(projectId: string, tab: Tab): Promise<SettingItemDto[]> {
    await this.requireProject(projectId);
    return (await this.rows(this.currentTeam.teamId, projectId, tab)).map(toDto);
  }

  async addSkill(projectId: string, input: AddSkill): Promise<SettingItemDto> {
    await this.requireProject(projectId);
    const parsed = parseGitUrl(input.gitUrl);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    // shortcut: any member may add a team-scope skill, restrict to Owners once auth exists
    const [row] = await this.db
      .insert(settingsItems)
      .values({
        id: input.scope === 'team' ? `team-${parsed.name}` : `${projectId}-${parsed.name}`,
        teamId: this.currentTeam.teamId,
        projectId: input.scope === 'team' ? null : projectId,
        kind: 'skills',
        name: parsed.name,
        description: `Added from ${parsed.url.replace(/^https:\/\//, '')}`,
        enabled: true,
        config: { gitUrl: parsed.url },
      })
      .onConflictDoNothing() // the unique constraint is the real duplicate check, also under concurrent adds
      .returning();
    if (!row) throw new ConflictException(`A ${input.scope} skill named ${parsed.name} already exists.`);
    return toDto(row);
  }

  async setSkillEnabled(projectId: string, skillId: string, enabled: boolean): Promise<SettingItemDto> {
    await this.requireProject(projectId);
    // The row must be this team's and either team-scoped or this project's: never another project's row.
    const [row] = await this.db
      .update(settingsItems)
      .set({ enabled })
      .where(
        and(
          eq(settingsItems.id, skillId),
          eq(settingsItems.teamId, this.currentTeam.teamId),
          eq(settingsItems.kind, 'skills'),
          or(isNull(settingsItems.projectId), eq(settingsItems.projectId, projectId)),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException(`Unknown skill ${skillId}`);
    return toDto(row);
  }

  // ---- SettingsReader (effective settings) ----

  async counts(teamId: string, projectId: string) {
    const [skills, mcp] = await Promise.all([this.effectiveRows(teamId, projectId, 'skills'), this.effectiveRows(teamId, projectId, 'mcp')]);
    return { skills: skills.length, mcpServers: mcp.length };
  }

  async runTools(teamId: string, projectId: string) {
    const [skills, mcp] = await Promise.all([this.effectiveRows(teamId, projectId, 'skills'), this.effectiveRows(teamId, projectId, 'mcp')]);
    const team = skills.filter((s) => s.projectId === null).length;
    return {
      skills: { total: skills.length, team, project: skills.length - team },
      mcpServers: [...new Set(mcp.map((m) => m.name))],
      needsApproval: [...new Set(mcp.flatMap((m) => stringList(m.config.needsApproval)))],
    };
  }

  async personas(teamId: string, projectId: string) {
    return (await this.effectiveRows(teamId, projectId, 'personas')).map((r) => ({ id: r.id, name: r.name, summary: r.description }));
  }

  async models(teamId: string, projectId: string): Promise<ModelOption[]> {
    const options = (await this.effectiveRows(teamId, projectId, 'models')).flatMap((r) => modelList(r.config.models));
    return [...new Map(options.map((m) => [m.id, m])).values()];
  }

  async roleSetups(teamId: string, projectId: string): Promise<RoleSetup[]> {
    const [roles, models] = await Promise.all([this.effectiveRows(teamId, projectId, 'roles'), this.models(teamId, projectId)]);
    return roles
      .flatMap((r): RoleSetup[] => {
        const c = r.config;
        if (!ROLE_ORDER.includes(c.role as RunRole) || typeof c.label !== 'string' || typeof c.defaultModelId !== 'string') return [];
        return [
          { role: c.role as RunRole, label: c.label, models, defaultModelId: c.defaultModelId, pinnedSkills: stringList(c.pinnedSkills), ...(typeof c.gate === 'string' && { gate: c.gate }) },
        ];
      })
      .sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
  }

  // ---- internals ----

  private async requireProject(projectId: string) {
    if (!(await this.projects.findById(this.currentTeam.teamId, projectId))) throw new NotFoundException(`Unknown project ${projectId}`);
  }

  /** The team's rows plus this project's rows for one tab, oldest first. */
  private rows(teamId: string, projectId: string, kind: Tab): Promise<SettingsRow[]> {
    return this.db
      .select()
      .from(settingsItems)
      .where(and(eq(settingsItems.teamId, teamId), eq(settingsItems.kind, kind), or(isNull(settingsItems.projectId), eq(settingsItems.projectId, projectId))))
      .orderBy(asc(settingsItems.createdAt), asc(settingsItems.id));
  }

  private async effectiveRows(teamId: string, projectId: string, kind: Tab) {
    return effective(await this.rows(teamId, projectId, kind));
  }
}
