import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull, or } from 'drizzle-orm';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { SkillGuidance } from '../contracts/services.js';
import type { Database } from '../database/database.js';
import { CurrentTeam } from '../session/current-team.js';
import { effective } from '../settings/resolve-overrides.js';
import { settingsItems } from '../settings/settings.schema.js';

// The design skills bundled with Forger (backend/skills, copied from the app-pipeline toolkit with their licenses: see skills/NOTICE.md).
// They are listed in the Skills tab like any skill (and can be switched off there), and the enabled ones are given to the Design agents as
// guidance. `inject` skills are general and are used by default, in the order listed (the budget below is spent top to bottom); the others
// start switched off: style-specific ones (Apple, iOS), a tool-driven one (ui-ux-pro-max needs its scripts), and brand-guidelines, which is a
// generic template with no design content of its own.
const BUNDLE: Record<string, { inject: boolean; screens: boolean; license: string }> = {
  'frontend-design': { inject: true, screens: true, license: 'Apache-2.0' },
  'refactoring-ui': { inject: true, screens: true, license: 'MIT' },
  'ux-heuristics': { inject: true, screens: true, license: 'MIT' },
  'web-typography': { inject: true, screens: false, license: 'MIT' },
  microinteractions: { inject: true, screens: false, license: 'MIT' },
  'brand-guidelines': { inject: false, screens: false, license: 'MIT' },
  'ui-ux-pro-max': { inject: false, screens: false, license: 'MIT' },
  'apple-design-system': { inject: false, screens: false, license: 'MIT' },
  'ios-hig-design': { inject: false, screens: false, license: 'MIT' },
};
const NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;
const MAX_FILE_BYTES = 64 * 1024;
/** What one skill contributes to a prompt, and all of them together: the opening of a skill holds its principles. */
export const PER_SKILL_CHARS = 4_500;
export const TOTAL_CHARS = 24_000;

export type BundledSkill = { name: string; description: string; body: string; license: string };

/** `name:` and the first line of `description:` from the frontmatter, and the body after it. Tolerant: a skill without frontmatter has no description. */
export function parseSkill(name: string, source: string): { description: string; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source);
  const front = m?.[1] ?? '';
  const desc = /^description:\s*(.*)$/m.exec(front)?.[1]?.trim().replace(/^['">|-]+\s*|['"]$/g, '') ?? '';
  return { description: desc.slice(0, 300) || `Design guidance: ${name}`, body: (m ? source.slice(m[0].length) : source).trim() };
}

/** The opening of a skill, cut at a paragraph (or line) boundary so a sentence is never split. */
export function opening(body: string, max: number): string {
  if (body.length <= max) return body;
  const cut = body.slice(0, max);
  const at = Math.max(cut.lastIndexOf('\n\n'), cut.lastIndexOf('\n'));
  return `${(at > max * 0.5 ? cut.slice(0, at) : cut).trimEnd()}\n[cut]`;
}

@Injectable()
export class SkillLibrary implements SkillGuidance, OnApplicationBootstrap {
  private readonly log = new Logger(SkillLibrary.name);
  private skills: Map<string, BundledSkill> | undefined;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly current: CurrentTeam,
  ) {}

  private get dir() {
    return resolve(process.env.FORGER_SKILLS_DIR ?? join(process.cwd(), 'skills'));
  }

  /** The skills found on disk (only names in the bundle list, only their SKILL.md, bounded). A missing folder is an empty library, not an error. */
  async load(): Promise<Map<string, BundledSkill>> {
    if (this.skills) return this.skills;
    const found = new Map<string, BundledSkill>();
    try {
      for (const entry of await readdir(this.dir)) {
        const meta = BUNDLE[entry];
        if (!meta || !NAME.test(entry)) continue;
        const file = join(this.dir, entry, 'SKILL.md');
        try {
          if ((await stat(file)).size > MAX_FILE_BYTES) continue;
          const { description, body } = parseSkill(entry, await readFile(file, 'utf8'));
          found.set(entry, { name: entry, description, body, license: meta.license });
        } catch {
          // a folder without a readable SKILL.md is skipped
        }
      }
    } catch {
      this.log.warn(`No bundled design skills found in ${this.dir}`);
    }
    return (this.skills = found);
  }

  /** Registers the bundled skills in the team's Skills tab once; a row that exists (and any toggle the user made) is left alone. */
  async onApplicationBootstrap(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      await this.register(this.current.teamId);
    } catch (error) {
      this.log.warn(`Bundled skills not registered: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async register(teamId: string): Promise<number> {
    let added = 0;
    for (const skill of (await this.load()).values()) {
      const meta = BUNDLE[skill.name]!;
      const rows = await this.db
        .insert(settingsItems)
        .values({
          id: `skill-${skill.name}`,
          teamId,
          projectId: null,
          kind: 'skills',
          name: skill.name,
          description: skill.description,
          detail: 'Design',
          enabled: meta.inject,
          config: { bundled: true, stage: 'design', inject: meta.inject, screens: meta.screens, license: meta.license },
        })
        .onConflictDoNothing()
        .returning({ id: settingsItems.id });
      added += rows.length;
    }
    return added;
  }

  /**
   * The guidance for a Design agent: the enabled bundled design skills of this project (a project can switch one off or replace it), each cut to
   * its opening. `forScreens` keeps only the skills that apply to drawing screens through the fixed component kit. Best effort: nothing on error.
   */
  async designGuidance(teamId: string, projectId: string, forScreens: boolean): Promise<{ text: string; names: string[] }> {
    try {
      const library = await this.load();
      const rows = await this.db
        .select()
        .from(settingsItems)
        .where(and(eq(settingsItems.teamId, teamId), eq(settingsItems.kind, 'skills'), or(isNull(settingsItems.projectId), eq(settingsItems.projectId, projectId))));
      const order = Object.keys(BUNDLE);
      const active = effective(rows)
        .filter((r) => r.config.bundled === true && r.config.stage === 'design' && r.config.inject === true && (!forScreens || r.config.screens === true))
        .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)); // the skills with the most principles first: the budget is spent in this order
      const parts: string[] = [];
      const names: string[] = [];
      let total = 0;
      for (const row of active) {
        const skill = library.get(row.name);
        if (!skill) continue;
        const text = `### ${skill.name}\n${opening(skill.body, PER_SKILL_CHARS)}`;
        if (total + text.length > TOTAL_CHARS) break;
        total += text.length;
        parts.push(text);
        names.push(skill.name);
      }
      return { text: parts.join('\n\n'), names };
    } catch (error) {
      this.log.warn(`Design skills unavailable: ${error instanceof Error ? error.message : String(error)}`);
      return { text: '', names: [] };
    }
  }
}
