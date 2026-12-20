import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq } from 'drizzle-orm';
import type { ProjectLookup, ProjectPersonaSetter, ProjectRecord } from '../contracts/services.js';
import type { Database } from '../database/database.js';
import { projects } from './projects.schema.js';

/** Leaf service: DB only, injects no other service. Provided to others as PROJECT_LOOKUP. */
@Injectable()
export class ProjectsService implements ProjectLookup, ProjectPersonaSetter {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async findById(teamId: string, id: string): Promise<ProjectRecord | null> {
    const [row] = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.teamId, teamId), eq(projects.id, id)));
    return row ? toRecord(row) : null;
  }

  async setPersona(teamId: string, id: string, personaId: string): Promise<void> {
    await this.db.update(projects).set({ personaId }).where(and(eq(projects.teamId, teamId), eq(projects.id, id)));
  }

  async list(teamId: string): Promise<ProjectRecord[]> {
    const rows = await this.db.select().from(projects).where(eq(projects.teamId, teamId)).orderBy(asc(projects.name));
    return rows.map(toRecord);
  }
}

const toRecord = (r: typeof projects.$inferSelect): ProjectRecord => ({ id: r.id, name: r.name, repoUrl: r.repoUrl, personaId: r.personaId });
