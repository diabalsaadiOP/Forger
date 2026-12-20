import { Body, Controller, Get, HttpCode, Logger, Param, Post, Res, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { saveToProjectSchema, workspaceSendSchema, type SaveToProject, type WorkspaceSend } from './chat.schemas.js';
import { ChatService } from './chat.service.js';
import { CurrentTeam } from '../session/current-team.js';
import { pipeEvents } from './sse.js';
import { WorkspaceChatService } from './workspace-chat.service.js';

@ApiTags('chat')
@Controller('chat')
@UsePipes(new StandardSchemaValidationPipe())
export class WorkspaceChatController {
  private readonly logger = new Logger(WorkspaceChatController.name);

  constructor(
    private readonly workspace: WorkspaceChatService,
    private readonly chat: ChatService,
    private readonly current: CurrentTeam,
  ) {}

  /** Matches `WorkspaceChatThread` in frontend/src/lib/api/types.ts. */
  @Get()
  @ApiOkResponse({ description: 'The latest workspace conversation of the team, or an empty "New chat"' })
  thread() {
    return this.workspace.thread();
  }

  /** Earlier workspace conversations, newest first (`ThreadSummary[]`). */
  @Get('threads')
  threads() {
    return this.workspace.threads();
  }

  /** One earlier conversation, in the same shape as `GET /chat`. 404 for an unknown id or another team's. */
  @Get('threads/:conversationId')
  threadById(@Param('conversationId', { schema: z.string().min(1).max(100) }) conversationId: string) {
    return this.workspace.thread(conversationId);
  }

  /**
   * Saves an answer (the question, the answer and its sources) into one project's memory. Only on the user's choice, and only for a project
   * of this team: 404 otherwise. Works for messages of the workspace chat and of project chats.
   */
  @Post('messages/:messageId/save')
  @HttpCode(201)
  save(@Param('messageId', { schema: z.string().min(1).max(100) }) messageId: string, @Body({ schema: saveToProjectSchema }) body: SaveToProject) {
    return this.chat.saveToProject(this.current.teamId, messageId, body.projectId);
  }

  /** Same stream as the project chat; `done` carries structured `sources`. 404, 400 and 503 are plain JSON before the stream opens. */
  @Post()
  async send(@Body({ schema: workspaceSendSchema }) body: WorkspaceSend, @Res() res: Response) {
    const prepared = await this.workspace.prepare(body);
    await pipeEvents(res, this.logger, (signal) => this.workspace.send(prepared, signal));
  }
}
