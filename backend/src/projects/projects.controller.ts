import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Post, NotFoundException, Param, Put, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiConflictResponse, ApiCreatedResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTeam } from '../session/current-team.js';
import { LocalReposService } from './local-repos.service.js';
import { ProjectsService } from './projects.service.js';
import { ProjectLifecycleService } from './project-lifecycle.service.js';
import { createProjectSchema, type CreateProject } from './projects.schemas.js';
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
    private readonly lifecycle: ProjectLifecycleService,
    private readonly localRepos: LocalReposService,
    private readonly projectsSvc: ProjectsService,
    private readonly current: CurrentTeam,
  ) {}

  /** Creates a project from { name, repoUrl, personaId? }; the id is a slug of the name. Answers the same view as GET /projects/:id. */
  @Post()
  @HttpCode(201)
  @ApiCreatedResponse({ description: 'The new project' })
  @ApiConflictResponse({ description: 'A project with this name (or slug) already exists' })
  create(@Body({ schema: createProjectSchema }) body: CreateProject) {
    return this.lifecycle.create(this.current.teamId, body);
  }

  /** Cancels the project's runs in flight, then deletes its runs, chats, project settings, repo token and graph nodes. */
  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The project and everything that belongs to it is gone' })
  @ApiNotFoundResponse({ description: 'Project not found.' })
  async remove(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.lifecycle.remove(this.current.teamId, id);
  }

  /** Stores the token encrypted; the response never contains it. */
  @Put(':id/repo-token')
  @HttpCode(200)
  async setRepoToken(@Param('id', { schema: idSchema }) id: string, @Body({ schema: repoTokenSchema }) body: { token: string }) {
    const project = await this.projectsSvc.findById(this.current.teamId, id);
    if (!project) throw new NotFoundException('Project not found.');
    if (this.localRepos.isLocal(project.repoUrl)) throw new BadRequestException('This project has no GitHub repository, so there is no token to set. Its runs create branches in its local folder.');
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
