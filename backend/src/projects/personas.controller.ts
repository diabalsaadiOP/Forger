import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentTeam } from '../session/current-team.js';
import { ProjectLifecycleService } from './project-lifecycle.service.js';

@ApiTags('projects')
@Controller('personas')
export class PersonasController {
  constructor(
    private readonly lifecycle: ProjectLifecycleService,
    private readonly current: CurrentTeam,
  ) {}

  /** `Persona[]`: the team personas a new project can choose from. */
  @Get()
  @ApiOkResponse({ description: 'The team personas' })
  list() {
    return this.lifecycle.teamPersonas(this.current.teamId);
  }
}
