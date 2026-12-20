import { Inject, Injectable, Optional } from '@nestjs/common';
import { ModelRegistry } from '../ai/model-registry.js';
import { USAGE_RECORDER, WEB_SEARCH, type UsageRecorder, type WebSearch } from '../contracts/services.js';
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
    @Optional() @Inject(USAGE_RECORDER) private readonly usage?: UsageRecorder,
    @Optional() @Inject(WEB_SEARCH) private readonly web?: WebSearch,
  ) {}

  async *generate({ text, role, modelId, signal, teamId, project, history, webSearch }: ReplyInput): AsyncGenerator<ReplyEvent> {
    const collector = new SourceCollector();
    const projectNames = await this.graph.projectNames();
    yield* streamReply({
      model: this.models.languageModel(modelId),
      system: buildSystemPrompt({ role, project, graphSearch: true, webSearch: Boolean(webSearch) }),
      history,
      text,
      tools: chatTools({ searchGraph: (q, n) => this.graph.search(project.id, q, n), projectNames, collector, ...(webSearch && this.web ? { web: this.web } : {}) }),
      collector,
      signal,
      onUsage: (u) => this.usage?.record({ teamId, projectId: project.id, source: 'chat', model: modelId, ...u }),
    });
  }
}
