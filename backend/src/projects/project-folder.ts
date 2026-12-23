import { ConflictException, NotFoundException } from '@nestjs/common';
import type { LocalRepos, ProjectLookup } from '../contracts/services.js';

/** The local folder of a project, for features that work on the code directly (the live preview, live edits). 404 for an unknown project, 409 for one that uses GitHub. */
export async function projectFolder(projects: ProjectLookup, localRepos: LocalRepos, teamId: string, id: string): Promise<{ key: string; dir: string }> {
  const project = await projects.findById(teamId, id);
  if (!project) throw new NotFoundException('Project not found.');
  const dir = localRepos.pathOf(project.repoUrl);
  if (!dir) throw new ConflictException('This works for projects whose code is in a local folder. This project uses a GitHub repository.');
  return { key: `${teamId}:${id}`, dir };
}
