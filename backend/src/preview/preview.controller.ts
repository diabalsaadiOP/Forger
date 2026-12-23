import { Controller, ConflictException, Get, HttpCode, Inject, NotFoundException, Param, Post, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { LOCAL_REPOS, PROJECT_LOOKUP, type LocalRepos, type ProjectLookup } from '../contracts/services.js';
import { CurrentTeam } from '../session/current-team.js';
import { PreviewService } from './preview.service.js';

const idSchema = z.string().trim().min(1).max(100);

/** The live preview of a project that keeps its code in a local folder. Starting it runs the project's dev server on this machine. */
@ApiTags('preview')
@Controller('projects/:id/preview')
@UsePipes(new StandardSchemaValidationPipe())
export class PreviewController {
  constructor(
    private readonly preview: PreviewService,
    private readonly current: CurrentTeam,
    @Inject(PROJECT_LOOKUP) private readonly projects: ProjectLookup,
    @Inject(LOCAL_REPOS) private readonly localRepos: LocalRepos,
  ) {}

  private async folder(id: string): Promise<{ key: string; dir: string }> {
    const project = await this.projects.findById(this.current.teamId, id);
    if (!project) throw new NotFoundException('Project not found.');
    const dir = this.localRepos.pathOf(project.repoUrl);
    if (!dir) throw new ConflictException('The live preview works for projects whose code is in a local folder. This project uses a GitHub repository.');
    return { key: `${this.current.teamId}:${id}`, dir };
  }

  @Get()
  async state(@Param('id', { schema: idSchema }) id: string) {
    const { key } = await this.folder(id);
    return this.preview.state(key);
  }

  @Post('start')
  @HttpCode(200)
  async start(@Param('id', { schema: idSchema }) id: string) {
    const { key, dir } = await this.folder(id);
    return this.preview.start(key, dir);
  }

  @Post('stop')
  @HttpCode(200)
  async stop(@Param('id', { schema: idSchema }) id: string) {
    const { key } = await this.folder(id);
    return this.preview.stop(key);
  }
}
