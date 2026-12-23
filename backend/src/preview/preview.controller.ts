import { Controller, Get, HttpCode, Inject, Param, Post, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { LOCAL_REPOS, PROJECT_LOOKUP, type LocalRepos, type ProjectLookup } from '../contracts/services.js';
import { projectFolder } from '../projects/project-folder.js';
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

  private folder(id: string) {
    return projectFolder(this.projects, this.localRepos, this.current.teamId, id);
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
