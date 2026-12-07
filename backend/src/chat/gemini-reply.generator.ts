import { Injectable } from '@nestjs/common';
import { ModelRegistry } from '../ai/model-registry.js';
import { buildSystemPrompt } from './chat-prompt.js';
import { SourceCollector } from './chat-sources.js';
import { chatTools } from './chat-tools.js';
import { GraphSearchService } from './graph-search.service.js';
import type { ReplyEvent, ReplyGenerator, ReplyInput } from './reply-generator.js';
import { streamReply } from './reply-stream.js';

/** Streams a real model reply (Gemini through the AI SDK) for a project chat; sources are computed from the tool results. */
@Injectable()
export class GeminiReplyGenerator implements ReplyGenerator {
  constructor(
    private readonly models: ModelRegistry,
    private readonly graph: GraphSearchService,
  ) {}

  async *generate({ text, role, modelId, signal, project, history }: ReplyInput): AsyncGenerator<ReplyEvent> {
    const collector = new SourceCollector();
    const projectNames = await this.graph.projectNames();
    yield* streamReply({
      model: this.models.languageModel(modelId),
      system: buildSystemPrompt({ role, project, graphSearch: true }),
      history,
      text,
      tools: chatTools({ searchGraph: (q, n) => this.graph.search(project.id, q, n), projectNames, collector }),
      collector,
      signal,
    });
  }
}
