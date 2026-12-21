import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import type { LocalRepos } from '../contracts/services.js';
import { HostGit } from '../sandbox/host-git.js';

const LOCAL = /^local:([a-z0-9][a-z0-9-]{0,39})$/;
const AUTHOR = { name: 'Forger', email: 'forger@localhost' };

/**
 * The local git folders of projects that have no GitHub repository. A folder is `<base>/<slug>`, the base being FORGER_PROJECTS_DIR or
 * ~/forger-projects. The slug has the shape `[a-z0-9-]` only and the path is checked to stay inside the base, so no request can reach
 * another folder. Deleting a project never deletes its folder: it holds the user's code.
 */
@Injectable()
export class LocalReposService implements LocalRepos {
  private readonly log = new Logger(LocalReposService.name);
  private readonly git = new HostGit(); // init and commit need no network and no local-path clone

  readonly base = resolve(process.env.FORGER_PROJECTS_DIR ?? join(homedir(), 'forger-projects'));

  isLocal(repoUrl: string): boolean {
    return LOCAL.test(repoUrl);
  }

  pathOf(repoUrl: string): string | null {
    const slug = LOCAL.exec(repoUrl)?.[1];
    if (!slug) return null;
    const dir = resolve(this.base, slug);
    return dir.startsWith(this.base + sep) ? dir : null;
  }

  /** Creates the folder with a git repository on `main` and a first commit (a README and a .gitignore). 409 when the folder already exists. */
  async create(slug: string, projectName: string): Promise<string> {
    const dir = this.pathOf(`local:${slug}`);
    if (!dir) throw new ConflictException('This project name cannot be used for a local folder.');
    await mkdir(this.base, { recursive: true });
    try {
      await mkdir(dir); // not recursive: an existing folder is a conflict, never reused (it could hold someone else's work)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ConflictException(`A folder named "${slug}" already exists in ${this.base}. Choose another project name.`);
      throw error;
    }
    try {
      if (!(await realpath(dir)).startsWith((await realpath(this.base)) + sep)) throw new Error('The folder is outside the projects directory.');
      await this.git.init(dir);
      await writeFile(join(dir, 'README.md'), `# ${projectName.replace(/[\r\n]+/g, ' ')}\n\nCreated by Forger. Each run adds a branch named forger/<run>; merge the ones you like.\n`);
      await writeFile(join(dir, '.gitignore'), 'node_modules/\n.env\n.env.*\ndist/\n.next/\n*.log\n');
      await this.git.commitAll(dir, 'Initial commit', AUTHOR);
      return dir;
    } catch (error) {
      await rm(dir, { recursive: true, force: true }); // a half-made folder is removed, so the next try starts clean
      this.log.warn(`Local folder for ${slug} could not be created: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  }
}
