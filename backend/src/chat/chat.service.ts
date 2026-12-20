import { randomUUID } from 'node:crypto';
import { BadRequestException, Inject, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import {
  PROJECT_VIEW,
  PROJECT_DOCS,
  SETTINGS_READER,
  WEB_SEARCH,
  type ModelOption,
  type ProjectDocs,
  type ProjectView,
  type ProjectViewReader,
  type RoleSetup,
  type SettingsReader,
  type WebSearch,
} from '../contracts/services.js';
import { DEFAULT_MODEL_ID } from '../ai/connected-models.js';
import { ModelRegistry } from '../ai/model-registry.js';
import type { Database } from '../database/database.js';
import { CurrentTeam } from '../session/current-team.js';
import { conversations, messages } from './chat.schema.js';
import type { SendMessage } from './chat.schemas.js';
import { applyCitations, type ChatSource } from './chat-sources.js';
import type { ChatMessage, ToolCall } from './chat.types.js';
import { REPLY_GENERATOR, type ReplyEvent, type ReplyGenerator, type ReplyHistoryMessage, type ReplyProject } from './reply-generator.js';

export type ChatThread = {
  project: ProjectView;
  title: string;
  roles: { role: RoleSetup['role']; label: string }[];
  models: ModelOption[];
  defaultRole: 'architect';
  defaultModelId: string;
  toolsLine: string;
  /** Whether the user can allow a web search for a message (a search key is configured). */
  webSearch: { available: boolean };
  messages: ChatMessage[];
};

export type ChatStreamEvent =
  | { event: 'tool_call'; data: ToolCall }
  | { event: 'token'; data: { text: string } }
  | { event: 'done'; data: ChatMessage };

/** One row of a chat history list. */
export type ThreadSummary = { id: string; title: string; updatedAt: string; messageCount: number; projectId: string | null };

export type PreparedSend = { teamId: string; projectId: string; body: SendMessage; speaker: string; project: ReplyProject };

const stripPrefix = (label: string) => label.replace(/^\d · /, '');
type MessageRow = typeof messages.$inferSelect;

function toMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    role: row.role as ChatMessage['role'],
    text: row.text,
    ...(row.speaker ? { speaker: row.speaker } : {}),
    ...(row.toolCalls ? { toolCalls: row.toolCalls as ToolCall[] } : {}),
    ...(row.sources ? { sources: row.sources as ChatMessage['sources'] } : {}),
  };
}

@Injectable()
export class ChatService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly currentTeam: CurrentTeam,
    @Inject(PROJECT_VIEW) private readonly projects: ProjectViewReader,
    @Inject(SETTINGS_READER) private readonly settings: SettingsReader,
    @Inject(REPLY_GENERATOR) private readonly replies: ReplyGenerator,
    private readonly models: ModelRegistry,
    @Optional() @Inject(PROJECT_DOCS) private readonly docs?: ProjectDocs,
    @Optional() @Inject(WEB_SEARCH) private readonly web?: WebSearch,
  ) {}

  get teamId() {
    return this.currentTeam.teamId;
  }

  async thread(projectId: string, conversationId?: string): Promise<ChatThread> {
    const teamId = this.currentTeam.teamId;
    const project = await this.projects.get(teamId, projectId);
    if (!project) throw new NotFoundException(`Unknown project ${projectId}`);
    const [roles, models] = await Promise.all([
      this.settings.roleSetups(teamId, projectId),
      this.settings.models(teamId, projectId),
    ]);
    const conversation = conversationId ? await this.conversationOf(teamId, projectId, conversationId) : (await this.latestConversation(teamId, projectId))[0];
    const rows = conversation
      ? await this.db
          .select()
          .from(messages)
          .where(and(eq(messages.teamId, teamId), eq(messages.conversationId, conversation.id)))
          .orderBy(asc(messages.position))
      : [];
    const connected = this.models.connectedOnly(models);
    const wanted = roles.find((r) => r.role === 'architect')?.defaultModelId;
    const defaultModelId = [wanted, DEFAULT_MODEL_ID].find((id) => connected.some((m) => m.id === id)) ?? connected[0]?.id ?? '';
    return {
      project,
      title: conversation?.title ?? 'New chat',
      roles: roles.map((r) => ({ role: r.role, label: stripPrefix(r.label) })),
      models: connected,
      defaultRole: 'architect',
      defaultModelId,
      toolsLine: `${project.skillCount} skills · ${project.mcpCount} MCP servers available`,
      webSearch: { available: this.web?.available() ?? false },
      messages: rows.map(toMessage),
    };
  }

  /** Everything that can fail with 404 or 400, so it happens before the stream starts. */
  async prepare(projectId: string, body: SendMessage): Promise<PreparedSend> {
    const teamId = this.currentTeam.teamId;
    const view = await this.projects.get(teamId, projectId);
    if (!view) throw new NotFoundException(`Unknown project ${projectId}`);
    const [roles, models, personas] = await Promise.all([
      this.settings.roleSetups(teamId, projectId),
      this.settings.models(teamId, projectId),
      this.settings.personas(teamId, projectId),
    ]);
    const role = roles.find((r) => r.role === body.role);
    if (!role) throw new BadRequestException(`Unknown role ${body.role} for this project`);
    const model = models.find((m) => m.id === body.modelId);
    if (!model) throw new BadRequestException(`Unknown model ${body.modelId} for this project`);
    if (body.conversationId) await this.conversationOf(teamId, projectId, body.conversationId); // 404 before the stream opens
    this.assertWebSearch(body.webSearch);
    // 400 for a model that is not connected, 503 when the key is missing: both before the stream opens.
    this.models.assertConnected(body.modelId);
    this.models.languageModel(body.modelId);
    const persona = personas.find((p) => p.id === view.persona.id);
    const project: ReplyProject = {
      id: view.id,
      name: view.name,
      repoUrl: view.repoUrl,
      personaId: view.persona.id,
      personaName: view.persona.name,
      personaSummary: persona?.summary ?? '',
    };
    return { teamId, projectId, body, project, speaker: `${stripPrefix(role.label)} · ${model.label.split(' · ')[0]}` };
  }

  /**
   * Persists the user message, then yields the reply events and persists the assistant message.
   * Disconnect rule: when `signal` aborts (the client went away) the generator is stopped and the assistant
   * message is NOT written, so there is never a half-written reply; the user message stays.
   */
  async *send(prepared: PreparedSend, signal: AbortSignal): AsyncGenerator<ChatStreamEvent> {
    const { teamId, projectId, body, speaker, project } = prepared;
    yield* this.stream({
      teamId,
      projectId,
      newConversation: body.newConversation ?? false,
      ...(body.conversationId ? { conversationId: body.conversationId } : {}),
      text: body.text,
      speaker,
      signal,
      generate: (history) => this.replies.generate({ text: body.text, role: body.role, modelId: body.modelId, signal, teamId, project, history, ...(body.webSearch ? { webSearch: true } : {}) }),
    });
  }

  /**
   * Shared by the project and the workspace chat (`projectId` null). Stores the user message, relays the reply events, then stores the
   * assistant message with its sources: the `[n]` markers of the final text are validated against the sources the tools produced.
   */
  async *stream(o: {
    teamId: string;
    projectId: string | null;
    newConversation: boolean;
    /** Continue this conversation (already checked to belong to the team and scope by `prepare`). */
    conversationId?: string;
    text: string;
    speaker: string;
    signal: AbortSignal;
    generate: (history: ReplyHistoryMessage[]) => AsyncIterable<ReplyEvent>;
  }): AsyncGenerator<ChatStreamEvent> {
    const { teamId, projectId, signal, speaker } = o;
    const conversationId = await this.saveUserMessage(teamId, projectId, o.text, o.newConversation, o.conversationId);
    const history = await this.recentMessages(teamId, conversationId);
    const toolCalls: ToolCall[] = [];
    let found: ChatSource[] = [];
    let raw = '';
    for await (const e of o.generate(history)) {
      if (signal.aborted) return;
      if (e.type === 'tool_call') {
        toolCalls.push(e.toolCall);
        yield { event: 'tool_call', data: e.toolCall };
      } else if (e.type === 'token') {
        raw += e.text;
        yield { event: 'token', data: { text: e.text } };
      } else {
        found = e.sources;
      }
    }
    if (signal.aborted) return;
    const { text, sources } = applyCitations(raw, found);
    const message: ChatMessage = { id: randomUUID(), role: 'assistant', text, speaker, toolCalls, sources };
    await this.db.transaction(async (tx) => {
      await tx.insert(messages).values({
        id: message.id,
        teamId,
        conversationId,
        role: 'assistant',
        text,
        speaker,
        toolCalls,
        sources,
        position: await this.nextPosition(tx, conversationId),
      });
      await tx.update(conversations).set({ updatedAt: new Date() }).where(and(eq(conversations.teamId, teamId), eq(conversations.id, conversationId)));
    });
    yield { event: 'done', data: message };
  }

  /** Last 20 messages, oldest first. */
  async messagesOf(teamId: string, conversationId: string): Promise<ChatMessage[]> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.teamId, teamId), eq(messages.conversationId, conversationId)))
      .orderBy(asc(messages.position));
    return rows.map(toMessage);
  }

  private async recentMessages(teamId: string, conversationId: string): Promise<ReplyHistoryMessage[]> {
    const rows = await this.db
      .select({ role: messages.role, text: messages.text })
      .from(messages)
      .where(and(eq(messages.teamId, teamId), eq(messages.conversationId, conversationId)))
      .orderBy(desc(messages.position))
      .limit(20);
    return rows.reverse().map((r) => ({ role: r.role as ReplyHistoryMessage['role'], text: r.text }));
  }

  /** 503 before any stream opens when the user asks for a web search and none is configured. */
  assertWebSearch(requested: boolean | undefined): void {
    if (requested && !this.web?.available()) throw new ServiceUnavailableException('Web search is not set up: add TAVILY_API_KEY to backend/.env.');
  }

  /**
   * Saves what an answer found into a project's memory, only when the user chooses to: the question, the answer and its sources become a note
   * on the project (listed with its documents, searchable in chat). 404 for a message or project that is not this team's.
   */
  async saveToProject(teamId: string, messageId: string, projectId: string) {
    if (!this.docs) throw new ServiceUnavailableException('Project memory is not available.');
    const project = await this.projects.get(teamId, projectId);
    if (!project) throw new NotFoundException(`Unknown project ${projectId}`);
    const [answer] = await this.db.select().from(messages).where(and(eq(messages.teamId, teamId), eq(messages.id, messageId), eq(messages.role, 'assistant')));
    if (!answer) throw new NotFoundException('Message not found.');
    const [question] = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.teamId, teamId), eq(messages.conversationId, answer.conversationId), eq(messages.role, 'user'), sql`${messages.position} < ${answer.position}`))
      .orderBy(desc(messages.position))
      .limit(1);
    const sources = (answer.sources as ChatSource[] | null) ?? [];
    const lines = sources.map((s) => `${s.n}. ${s.url ? `[${s.title}](${s.url})` : `${s.title} (${s.kind}${s.projectName ? `, ${s.projectName}` : ''})`}${s.cited ? '' : ' (consulted, not cited)'}`);
    const title = `Chat note: ${(question?.text ?? answer.text).replace(/\s+/g, ' ').slice(0, 80)}`;
    const content = [`# ${title}`, `Saved from a chat on ${new Date().toISOString().slice(0, 10)}.`, '', '## Question', question?.text ?? '(not found)', '', '## Answer', answer.text, ...(lines.length ? ['', '## Sources', ...lines] : [])].join('\n');
    const doc = await this.docs.addNote(teamId, projectId, title, content);
    return { id: doc.id, title: doc.title, projectId, projectName: project.name };
  }

  /** Earlier conversations of a project (or of the workspace when `projectId` is null), newest first. */
  async threadsOf(teamId: string, projectId: string | null): Promise<ThreadSummary[]> {
    const rows = await this.db
      .select({ id: conversations.id, title: conversations.title, updatedAt: conversations.updatedAt, projectId: conversations.projectId, count: sql<number>`(select count(*)::int from ${messages} where ${messages.conversationId} = ${conversations.id})` })
      .from(conversations)
      .where(and(eq(conversations.teamId, teamId), projectId === null ? isNull(conversations.projectId) : eq(conversations.projectId, projectId)))
      .orderBy(desc(conversations.updatedAt))
      .limit(100); // shortcut: the newest 100 conversations, add paging when a project has more
    return rows.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updatedAt.toISOString(), messageCount: r.count, projectId: r.projectId }));
  }

  /** One conversation of this team and scope, or 404: never another team's or another project's. */
  async conversationOf(teamId: string, projectId: string | null, id: string) {
    const [row] = await this.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.teamId, teamId), eq(conversations.id, id), projectId === null ? isNull(conversations.projectId) : eq(conversations.projectId, projectId)));
    if (!row) throw new NotFoundException('Conversation not found.');
    return row;
  }

  /** The latest conversation of a project, or of the workspace when `projectId` is null. */
  latestConversation(teamId: string, projectId: string | null) {
    return this.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.teamId, teamId), projectId === null ? isNull(conversations.projectId) : eq(conversations.projectId, projectId)))
      .orderBy(desc(conversations.updatedAt))
      .limit(1);
  }

  private async nextPosition(db: Pick<Database, 'select'>, conversationId: string): Promise<number> {
    const [row] = await db
      .select({ max: sql<number>`coalesce(max(${messages.position}), 0)::int` })
      .from(messages)
      .where(eq(messages.conversationId, conversationId));
    return (row?.max ?? 0) + 1;
  }

  // shortcut: two simultaneous first messages in a project can create two conversations, and two simultaneous sends in one conversation can collide on the unique position (the loser gets a 500); add a lock or retry when a project has several active users.
  private async saveUserMessage(teamId: string, projectId: string | null, text: string, newConversation: boolean, conversationId?: string): Promise<string> {
    return this.db.transaction(async (tx) => {
      const [existing] = newConversation
        ? []
        : conversationId
          ? await tx.select().from(conversations).where(and(eq(conversations.teamId, teamId), eq(conversations.id, conversationId), projectId === null ? isNull(conversations.projectId) : eq(conversations.projectId, projectId)))
          : await tx
            .select()
            .from(conversations)
            .where(and(eq(conversations.teamId, teamId), projectId === null ? isNull(conversations.projectId) : eq(conversations.projectId, projectId)))
            .orderBy(desc(conversations.updatedAt))
            .limit(1);
      const id = existing?.id ?? randomUUID();
      if (!existing) {
        await tx.insert(conversations).values({ id, teamId, projectId, title: text.slice(0, 80) });
      }
      await tx.insert(messages).values({
        id: randomUUID(),
        teamId,
        conversationId: id,
        role: 'user',
        text,
        position: await this.nextPosition(tx, id),
      });
      await tx.update(conversations).set({ updatedAt: new Date() }).where(and(eq(conversations.teamId, teamId), eq(conversations.id, id)));
      return id;
    });
  }
}
