import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { projectDocs } from '../src/foundation/foundation.schema.js';

/** Approved business, authenticity and design documents, so a run on this project skips the first-run workflow (triage decides the rest). */
export async function seedFoundation(db: NodePgDatabase, teamId: string, projectIds: string[]): Promise<void> {
  for (const projectId of projectIds) {
    await db.insert(projectDocs).values(
      (['business', 'authenticity', 'design'] as const).map((kind) => ({ teamId, projectId, kind, title: kind, content: `# ${kind}\nApproved ${kind} document for tests.` })),
    );
  }
}
