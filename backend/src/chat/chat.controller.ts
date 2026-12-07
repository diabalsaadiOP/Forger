import { Body, Controller, Get, Logger, Param, Post, Query, Res, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { ChatService } from './chat.service.js';
import { searchQuerySchema, sendMessageSchema, type SearchQuery, type SendMessage } from './chat.schemas.js';
import { GraphSearchService } from './graph-search.service.js';
import { sseFrame } from './sse.js';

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

  /** Streams `tool_call`, `token` and `done` events (text/event-stream). 404 and 400 are plain JSON before the stream opens. */
  @Post('chat')
  async send(@Param('id', projectId) id: string, @Body({ schema: sendMessageSchema }) body: SendMessage, @Res() res: Response) {
    const prepared = await this.chat.prepare(id, body);

    const abort = new AbortController();
    // 'close' fires when the socket goes away; after a normal end writableEnded is already true.
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    try {
      for await (const e of this.chat.send(prepared, abort.signal)) {
        if (abort.signal.aborted) break;
        res.write(sseFrame(e.event, e.data));
      }
    } catch (error) {
      // The stream is already open, so the failure travels as an event instead of a status code.
      if (!abort.signal.aborted && !res.writableEnded) {
        res.write(sseFrame('error', { message: 'The model could not answer. Try again.' }));
      }
      // The real cause stays server side; it never contains the key or the prompt.
      if (!abort.signal.aborted) this.logger.error(`Chat reply failed: ${error instanceof Error ? error.message : String(error)}`);
      if (!(error instanceof Error)) throw error;
    } finally {
      if (!res.writableEnded) res.end();
    }
  }

  @Get('graph/search')
  @ApiOkResponse({ description: 'Run, Decision and Artifact nodes of the team matching q (503 when Neo4j is down)' })
  graphSearch(@Param('id', projectId) id: string, @Query({ schema: searchQuerySchema }) query: SearchQuery) {
    return this.search.search(id, query.q, query.limit);
  }
}
