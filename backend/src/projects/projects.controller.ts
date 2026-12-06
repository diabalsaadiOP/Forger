import { Controller, Get } from '@nestjs/common';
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
}
