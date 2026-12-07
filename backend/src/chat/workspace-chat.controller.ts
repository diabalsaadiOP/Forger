import { Body, Controller, Get, Logger, Post, Res, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { workspaceSendSchema, type WorkspaceSend } from './chat.schemas.js';
import { pipeEvents } from './sse.js';
import { WorkspaceChatService } from './workspace-chat.service.js';

@ApiTags('chat')
@Controller('chat')
@UsePipes(new StandardSchemaValidationPipe())
export class WorkspaceChatController {
  private readonly logger = new Logger(WorkspaceChatController.name);

  constructor(private readonly workspace: WorkspaceChatService) {}

  /** Matches `WorkspaceChatThread` in frontend/src/lib/api/types.ts. */
  @Get()
  @ApiOkResponse({ description: 'The latest workspace conversation of the team, or an empty "New chat"' })
  thread() {
    return this.workspace.thread();
  }

  /** Same stream as the project chat; `done` carries structured `sources`. 404, 400 and 503 are plain JSON before the stream opens. */
  @Post()
  async send(@Body({ schema: workspaceSendSchema }) body: WorkspaceSend, @Res() res: Response) {
    const prepared = await this.workspace.prepare(body);
    await pipeEvents(res, this.logger, (signal) => this.workspace.send(prepared, signal));
  }
}
