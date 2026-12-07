import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import type { Env } from '../config/env.js';
import type { RepoCredentials } from '../contracts/services.js';
import { decrypt, encrypt } from '../crypto/secret-box.js';
import type { Database } from '../database/database.js';
import { projects } from './projects.schema.js';

/** Stores the repo token encrypted. Provided to others as REPO_CREDENTIALS. Never logs or returns a token. */
@Injectable()
export class RepoCredentialsService implements RepoCredentials {
  private readonly log = new Logger(RepoCredentialsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async getToken(teamId: string, projectId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ blob: projects.repoTokenEncrypted })
      .from(projects)
      .where(and(eq(projects.teamId, teamId), eq(projects.id, projectId)));
    if (!row?.blob) return null;
    const secret = this.config.get('FORGER_SECRET', { infer: true });
    if (!secret) {
      this.log.warn(`Repo token for project ${projectId} cannot be read: FORGER_SECRET is not set.`);
      return null;
    }
    try {
      return decrypt(row.blob, secret);
    } catch {
      this.log.warn(`Repo token for project ${projectId} could not be decrypted (wrong FORGER_SECRET or corrupted value).`);
      return null;
    }
  }

  /** false when the project does not exist for this team. */
  async setToken(teamId: string, projectId: string, token: string): Promise<boolean> {
    const secret = this.config.get('FORGER_SECRET', { infer: true });
    if (!secret) throw new ServiceUnavailableException('Repository tokens cannot be stored: FORGER_SECRET is not set.');
    return this.write(teamId, projectId, encrypt(token, secret));
  }

  async clearToken(teamId: string, projectId: string): Promise<boolean> {
    return this.write(teamId, projectId, null);
  }

  private async write(teamId: string, projectId: string, blob: string | null): Promise<boolean> {
    const rows = await this.db
      .update(projects)
      .set({ repoTokenEncrypted: blob })
      .where(and(eq(projects.teamId, teamId), eq(projects.id, projectId)))
      .returning({ id: projects.id });
    return rows.length > 0;
  }
}
