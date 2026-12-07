import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentTeam } from '../session/current-team.js';
import { ProjectViewService } from './project-view.service.js';

@ApiTags('projects')
@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly view: ProjectViewService,
    private readonly current: CurrentTeam,
  ) {}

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
