import { Controller, Get, Inject, NotFoundException, Param, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PROJECT_LOOKUP, type ProjectLookup } from '../contracts/services.js';
import { CurrentTeam } from '../session/current-team.js';
import { UsageService } from './usage.service.js';

const idSchema = z.string().trim().min(1).max(100);

// Matches frontend/src/lib/api: getProjectUsage and getRunUsage.
@ApiTags('usage')
@Controller()
@UsePipes(new StandardSchemaValidationPipe())
export class UsageController {
  constructor(
    private readonly usage: UsageService,
    private readonly current: CurrentTeam,
    @Inject(PROJECT_LOOKUP) private readonly projects: ProjectLookup,
  ) {}

  @Get('projects/:id/usage')
  async project(@Param('id', { schema: idSchema }) id: string) {
    if (!(await this.projects.findById(this.current.teamId, id))) throw new NotFoundException('Project not found.');
    return this.usage.forProject(this.current.teamId, id);
  }

  /** Team scoped: a run of another team simply has no rows. */
  @Get('runs/:id/usage')
  run(@Param('id', { schema: idSchema }) id: string) {
    return this.usage.forRun(this.current.teamId, id);
  }
}
