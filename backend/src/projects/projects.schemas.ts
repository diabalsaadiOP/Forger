import { z } from 'zod';
import { parseGithubRepo } from '../sandbox/repo-url.js';

export const RESERVED_SLUG = 'new'; // the frontend uses /projects/new

// Letters, digits, spaces and - _ . & ' only. Mirrored in frontend/src/lib/project-input.ts.
const NAME = /^[\p{L}\p{N} _.&'-]+$/u;

export const createProjectSchema = z.object({
  name: z
    .string('Enter a project name.')
    .trim()
    .min(1, 'Enter a project name.')
    .max(60, 'A project name is at most 60 characters.')
    .regex(NAME, `A project name may use letters, digits, spaces and - _ . & ' only.`),
  // Optional: a project without a GitHub repository gets a local git folder created by Forger (see local-repos.service.ts).
  repoUrl: z
    .string()
    .trim()
    .max(300, 'The repository is at most 300 characters.')
    .optional()
    .transform((raw, ctx) => {
      if (!raw) return undefined;
      try {
        return parseGithubRepo(raw);
      } catch (e) {
        ctx.addIssue({ code: 'custom', message: e instanceof Error ? e.message : 'Repository URL is not valid.' });
        return z.NEVER;
      }
    }),
  personaId: z.string().trim().min(1, 'Choose a persona.').max(100).optional(),
});
export type CreateProject = z.infer<typeof createProjectSchema>;

/** `a-z0-9-`, repeats collapsed, trimmed, at most 40 characters, never empty. */
export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug || 'project';
}
