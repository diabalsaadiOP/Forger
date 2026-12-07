import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Put, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTeam } from '../session/current-team.js';
import { ProjectViewService } from './project-view.service.js';
import { RepoCredentialsService } from './repo-credentials.service.js';
import { repoTokenSchema } from './repo-token.schema.js';

const idSchema = z.string().min(1).max(200);

@ApiTags('projects')
@Controller('projects')
@UsePipes(new StandardSchemaValidationPipe())
export class ProjectsController {
  constructor(
    private readonly view: ProjectViewService,
    private readonly credentials: RepoCredentialsService,
    private readonly current: CurrentTeam,
  ) {}

  /** Stores the token encrypted; the response never contains it. */
  @Put(':id/repo-token')
  @HttpCode(200)
  async setRepoToken(@Param('id', { schema: idSchema }) id: string, @Body({ schema: repoTokenSchema }) body: { token: string }) {
    if (!(await this.credentials.setToken(this.current.teamId, id, body.token))) throw new NotFoundException('Project not found.');
    return { repoTokenSet: true };
  }

  @Delete(':id/repo-token')
  @HttpCode(200)
  async clearRepoToken(@Param('id', { schema: idSchema }) id: string) {
    if (!(await this.credentials.clearToken(this.current.teamId, id))) throw new NotFoundException('Project not found.');
    return { repoTokenSet: false };
  }

  /** Matches `Project[]` in frontend/src/lib/api/types.ts. */
  @Get()
  @ApiOkResponse({ description: 'The team projects with status derived from their runs' })
  list() {
    return this.view.list(this.current.teamId);
  }

  /** One `Project`; 404 when the team has no such project. */
  @Get(':id')
  @ApiOkResponse({ description: 'One project with status derived from its runs' })
  async get(@Param('id') id: string) {
    const project = await this.view.get(this.current.teamId, id);
    if (!project) throw new NotFoundException('Project not found.');
    return project;
  }
}
