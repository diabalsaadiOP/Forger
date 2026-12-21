import { Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { CONNECTED_MODELS, DEFAULT_MODEL_ID } from '../ai/connected-models.js';
import { ModelRegistry } from '../ai/model-registry.js';
import { PROJECT_LOOKUP, PROJECT_VIEW, USAGE_RECORDER, WEB_SEARCH, type ModelOption, type ProjectLookup, type ProjectViewReader, type UsageRecorder, type WebSearch } from '../contracts/services.js';
import { CurrentTeam } from '../session/current-team.js';
import { buildWorkspacePrompt } from './chat-prompt.js';
import { SourceCollector } from './chat-sources.js';
import { chatTools } from './chat-tools.js';
import { ChatService, type ChatStreamEvent } from './chat.service.js';
import type { WorkspaceSend } from './chat.schemas.js';
import type { ChatMessage } from './chat.types.js';
import { GraphSearchService } from './graph-search.service.js';
import type { ReplyEvent, ReplyHistoryMessage } from './reply-generator.js';
import { streamReply } from './reply-stream.js';

/** Matches `WorkspaceChatThread` in frontend/src/lib/api/types.ts. */
export type WorkspaceChatThread = {
  title: string;
  models: ModelOption[];
  defaultModelId: string;
  messages: ChatMessage[];
  /** For the scope select. */
  projects: { id: string; name: string }[];
  toolsLine: string;
  /** Whether the user can allow a web search for a message (a search key is configured). */
  webSearch: { available: boolean };
};

export type PreparedWorkspaceSend = { teamId: string; body: WorkspaceSend; scope?: { id: string; name: string }; speaker: string };

/** The chat that is not tied to a project: it answers from the knowledge graph of the whole team (or one project) and shows its sources. */
@Injectable()
export class WorkspaceChatService {
  constructor(
    private readonly chat: ChatService,
    private readonly graph: GraphSearchService,
    private readonly currentTeam: CurrentTeam,
    private readonly models: ModelRegistry,
    @Inject(PROJECT_LOOKUP) private readonly lookup: ProjectLookup,
    @Inject(PROJECT_VIEW) private readonly view: ProjectViewReader,
    @Optional() @Inject(USAGE_RECORDER) private readonly usage?: UsageRecorder,
    @Optional() @Inject(WEB_SEARCH) private readonly web?: WebSearch,
  ) {}

  async thread(conversationId?: string): Promise<WorkspaceChatThread> {
    const teamId = this.currentTeam.teamId;
    const [projects, conversation] = await Promise.all([
      this.lookup.list(teamId),
      conversationId ? this.chat.conversationOf(teamId, null, conversationId) : this.chat.latestConversation(teamId, null).then((rows) => rows[0]),
    ]);
    const connected = Object.entries(CONNECTED_MODELS).filter(([id]) => this.models.configured(id)).map(([id, label]) => ({ id, label })); // only models whose provider key is set
    return {
      title: conversation?.title ?? 'New chat',
      models: connected,
      defaultModelId: DEFAULT_MODEL_ID,
      messages: conversation ? await this.chat.messagesOf(teamId, conversation.id) : [],
      projects: projects.map((p) => ({ id: p.id, name: p.name })),
      toolsLine: `Searches the knowledge graph of ${projects.length} ${projects.length === 1 ? 'project' : 'projects'}. ${this.web?.available() ? 'Web search only when you allow it for a message.' : 'No web search.'}`,
      webSearch: { available: this.web?.available() ?? false },
    };
  }

  threads() {
    return this.chat.threadsOf(this.currentTeam.teamId, null);
  }

  /** Everything that can fail with 404, 400 or 503, so it happens before the stream starts. */
  async prepare(body: WorkspaceSend): Promise<PreparedWorkspaceSend> {
    const teamId = this.currentTeam.teamId;
    let scope: PreparedWorkspaceSend['scope'];
    if (body.projectId) {
      const project = await this.lookup.findById(teamId, body.projectId);
      if (!project) throw new NotFoundException(`Unknown project ${body.projectId}`);
      scope = { id: project.id, name: project.name };
    }
    if (body.conversationId) await this.chat.conversationOf(teamId, null, body.conversationId); // 404 before the stream opens
    this.chat.assertWebSearch(body.webSearch); // 503
    this.models.assertConnected(body.modelId); // 400
    this.models.languageModel(body.modelId); // 503 without a key
    const label = CONNECTED_MODELS[body.modelId as keyof typeof CONNECTED_MODELS].split(' · ')[0];
    return { teamId, body, scope, speaker: `Workspace · ${label}` };
  }

  async *send(prepared: PreparedWorkspaceSend, signal: AbortSignal): AsyncGenerator<ChatStreamEvent> {
    const { teamId, body, speaker } = prepared;
    yield* this.chat.stream({
      teamId,
      projectId: null,
      newConversation: body.newConversation ?? false,
      ...(body.conversationId ? { conversationId: body.conversationId } : {}),
      text: body.text,
      speaker,
      signal,
      generate: (history) => this.reply(prepared, history, signal),
    });
  }

  private async *reply({ body, scope }: PreparedWorkspaceSend, history: ReplyHistoryMessage[], signal: AbortSignal): AsyncGenerator<ReplyEvent> {
    const collector = new SourceCollector();
    const projectNames = await this.graph.projectNames();
    yield* streamReply({
      model: this.models.languageModel(body.modelId),
      system: buildWorkspacePrompt({ teamName: this.currentTeam.team.name, projectNames: [...projectNames.values()], scopeName: scope?.name, webSearch: Boolean(body.webSearch) }),
      history,
      text: body.text,
      tools: chatTools({ searchGraph: (q, n) => this.graph.searchTeam(q, n, scope?.id), projectNames, listProjects: () => this.listProjects(scope?.id), collector, ...(body.webSearch && this.web ? { web: this.web } : {}) }),
      collector,
      signal,
      onUsage: (u) => this.usage?.record({ teamId: this.currentTeam.teamId, projectId: scope?.id ?? null, source: 'chat', model: body.modelId, ...u }),
    });
  }

  private async listProjects(scopeId?: string) {
    const teamId = this.currentTeam.teamId;
    const all = await this.lookup.list(teamId);
    const picked = scopeId ? all.filter((p) => p.id === scopeId) : all;
    return Promise.all(picked.map(async (p) => ({ id: p.id, name: p.name, repoUrl: p.repoUrl, status: (await this.view.get(teamId, p.id))?.status ?? 'idle' })));
  }
}
