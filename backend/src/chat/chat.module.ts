import { Module } from '@nestjs/common';
import { CannedReplyGenerator } from './canned-reply.generator.js';
import { GeminiReplyGenerator } from './gemini-reply.generator.js';
import { ChatController } from './chat.controller.js';
import { WorkspaceChatController } from './workspace-chat.controller.js';
import { WorkspaceChatService } from './workspace-chat.service.js';
import { ChatService } from './chat.service.js';
import { GraphSearchService } from './graph-search.service.js';
import { REPLY_GENERATOR } from './reply-generator.js';

// Consumes PROJECT_LOOKUP, PROJECT_VIEW and SETTINGS_READER (global tokens from the Projects and Settings modules). Provides no token.
@Module({
  controllers: [ChatController, WorkspaceChatController],
  providers: [ChatService, WorkspaceChatService, GraphSearchService, CannedReplyGenerator, GeminiReplyGenerator, { provide: REPLY_GENERATOR, useExisting: GeminiReplyGenerator }],
})
export class ChatModule {}
