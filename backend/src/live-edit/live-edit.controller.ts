import { Body, Controller, Get, HttpCode, Inject, Param, Post, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { LOCAL_REPOS, PROJECT_LOOKUP, type LocalRepos, type ProjectLookup } from '../contracts/services.js';
import { projectFolder } from '../projects/project-folder.js';
import { CurrentTeam } from '../session/current-team.js';
import { LiveEditService, MAX_MESSAGE } from './live-edit.service.js';

const idSchema = z.string().trim().min(1).max(100);
const startSchema = z.object({ message: z.string().trim().min(1, 'Say what to change.').max(MAX_MESSAGE), modelId: z.string().trim().min(1).max(100).optional() });

/** Quick edits made live from the chat, in a project's local folder. */
@ApiTags('live-edit')
@Controller('projects/:id/live-edit')
@UsePipes(new StandardSchemaValidationPipe())
export class LiveEditController {
  constructor(
    private readonly edits: LiveEditService,
    private readonly current: CurrentTeam,
    @Inject(PROJECT_LOOKUP) private readonly projects: ProjectLookup,
    @Inject(LOCAL_REPOS) private readonly localRepos: LocalRepos,
  ) {}

  private folder(id: string) {
    return projectFolder(this.projects, this.localRepos, this.current.teamId, id);
  }

  @Get()
  async list(@Param('id', { schema: idSchema }) id: string) {
    const { key } = await this.folder(id);
    return { jobs: this.edits.list(key) };
  }

  @Post()
  @HttpCode(200)
  async start(@Param('id', { schema: idSchema }) id: string, @Body({ schema: startSchema }) body: { message: string; modelId?: string }) {
    const { key, dir } = await this.folder(id);
    return this.edits.start(key, { teamId: this.current.teamId, projectId: id }, dir, body.message, body.modelId);
  }

  @Post(':editId/undo')
  @HttpCode(200)
  async undo(@Param('id', { schema: idSchema }) id: string, @Param('editId', { schema: idSchema }) editId: string) {
    const { key, dir } = await this.folder(id);
    return this.edits.undo(key, dir, editId);
  }
}
