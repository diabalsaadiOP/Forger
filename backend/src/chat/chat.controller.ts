import { Body, Controller, Get, Logger, Param, Post, Query, Res, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { ChatService } from './chat.service.js';
import { searchQuerySchema, sendMessageSchema, type SearchQuery, type SendMessage } from './chat.schemas.js';
import { GraphSearchService } from './graph-search.service.js';
import { pipeEvents } from './sse.js';

const projectId = { schema: z.string().min(1).max(200) };

// The pipe is bound here so the controller validates the same way with or without main.ts's setup.
@ApiTags('chat')
@Controller('projects/:id')
@UsePipes(new StandardSchemaValidationPipe())
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  constructor(
    private readonly chat: ChatService,
    private readonly search: GraphSearchService,
  ) {}

  /** Matches `ChatThread` in frontend/src/lib/api/types.ts. */
  @Get('chat')
  @ApiOkResponse({ description: 'The project chat thread (404 for an unknown project)' })
  thread(@Param('id', projectId) id: string) {
    return this.chat.thread(id);
  }

  /** Earlier conversations of this project, newest first (`ThreadSummary[]`). */
  @Get('chat/threads')
  async threads(@Param('id', projectId) id: string) {
    await this.chat.thread(id); // 404 for an unknown project
    return this.chat.threadsOf(this.chat.teamId, id);
  }

  /** One earlier conversation, in the same shape as `GET /projects/:id/chat`. */
  @Get('chat/threads/:conversationId')
  threadById(@Param('id', projectId) id: string, @Param('conversationId', projectId) conversationId: string) {
    return this.chat.thread(id, conversationId);
  }

  /** Streams `tool_call`, `token` and `done` events (text/event-stream). 404 and 400 are plain JSON before the stream opens. */
  @Post('chat')
  async send(@Param('id', projectId) id: string, @Body({ schema: sendMessageSchema }) body: SendMessage, @Res() res: Response) {
    const prepared = await this.chat.prepare(id, body);

    await pipeEvents(res, this.logger, (signal) => this.chat.send(prepared, signal));
  }

  @Get('graph/search')
  @ApiOkResponse({ description: 'Run, Decision and Artifact nodes of the team matching q (503 when Neo4j is down)' })
  graphSearch(@Param('id', projectId) id: string, @Query({ schema: searchQuerySchema }) query: SearchQuery) {
    return this.search.search(id, query.q, query.limit);
  }
}
