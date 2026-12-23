"use client";

import Link from "next/link";
import { useState } from "react";
import { AssistantMessage, Composer, MessageLog, selectClass, UserMessage } from "@/components/chat/chat-parts";
import { ChatHistory } from "@/components/chat/history";
import { useChatHistory } from "@/components/chat/use-chat-history";
import { MAX_MESSAGE, useChatSession } from "@/components/chat/use-chat-session";
import type { ChatThread, RunRole, ThreadSummary } from "@/lib/api/types";
import type { OpenChat } from "@/lib/chat-history";
import { cannedReply } from "@/lib/chat-stream";
import { personaLabel } from "@/lib/persona-input";
import { stashRunRequest } from "@/lib/run-handoff";
import { LiveEditPanel } from "./live-edit-panel";
import { PreviewPanel } from "./preview-panel";

export function Chat({ thread, threads, open, projects, live }: { thread: ChatThread; threads: ThreadSummary[]; open: OpenChat; projects: { id: string; name: string }[]; live?: { apiUrl: string } }) {
  const basePath = `/projects/${thread.project.id}/chat`;
  const history = useChatHistory({ basePath, projectId: thread.project.id, open, live: !!live });
  const [role, setRole] = useState<RunRole>(thread.defaultRole);
  const [modelId, setModelId] = useState(thread.defaultModelId);
  const chat = useChatSession({
    initial: thread.messages,
    live,
    projectId: thread.project.id,
    buildBody: (text, webSearch) => history.withTarget({ role, modelId, text, ...(webSearch ? { webSearch: true } : {}) }),
    speaker: () => `${thread.roles.find((r) => r.role === role)?.label} · ${thread.models.find((m) => m.id === modelId)?.label.split(" · ")[0]}`,
    mockReply: cannedReply,
    onAccepted: history.onAccepted,
    onFinished: history.onFinished,
  });
  const { messages, last, streaming } = chat;

  return (
    <div className="-mx-5 -my-8 flex min-h-screen min-w-0 flex-col md:-mx-10 md:flex-row">
      <ChatHistory threads={threads} selectedId={open.selectedId} basePath={basePath} isNew={open.mode === "new"} />
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
      {open.notFound && (
        <p role="status" className="m-0 border-b border-border bg-warn/3 px-5 py-2 text-[13px] text-text2 md:px-8">
          That chat was not found.
        </p>
      )}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 md:px-8">
        <div className="min-w-0">
          <div className="text-[12.5px] text-muted">{thread.project.name}</div>
          <h1 className="m-0 mt-0.5 text-[17px] font-semibold">{thread.title}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Role
            <select value={role} onChange={(e) => setRole(e.target.value as RunRole)} className={selectClass}>
              {thread.roles.map((r) => (
                <option key={r.role} value={r.role}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Model
            <select value={modelId} onChange={(e) => setModelId(e.target.value)} className={selectClass}>
              {thread.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <span className="flex items-center rounded-[7px] border border-border2 px-2.5 text-[12.5px] text-text3">Persona · {personaLabel(thread.project.persona)}</span>
        </div>
      </header>
      {live && <PreviewPanel projectId={thread.project.id} />}
      {live && <LiveEditPanel projectId={thread.project.id} modelId={modelId} />}

      <MessageLog streaming={streaming} thinking={chat.waitingForFirstToken} endRef={chat.endRef}>
        {messages.length === 0 && <p className="m-0 text-[13px] text-muted">No messages yet. Ask about the code, past decisions, or start planning a change.</p>}
        {messages.map((m, i) => {
          if (m.role === "user") return <UserMessage key={m.id} text={m.text} />;
          const runRequest = (streaming && i === last) || m.failed ? undefined : (messages[i - 1]?.text ?? m.text).slice(0, MAX_MESSAGE);
          return (
            <AssistantMessage
              key={m.id}
              message={m}
              index={i}
              streaming={streaming && i === last}
              save={{ projects, defaultProjectId: thread.project.id }}
              onRetry={m.failed && !streaming ? () => chat.retry(i) : undefined}
              extra={
                runRequest && (
                  <div>
                    <Link
                      href={`/projects/${thread.project.id}/runs/new`}
                      onClick={() => stashRunRequest(runRequest)}
                      onAuxClick={() => stashRunRequest(runRequest)}
                      className="inline-flex h-[34px] items-center rounded-[7px] border border-accent px-3 text-[13px] font-medium text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                      Start a run from this
                    </Link>
                  </div>
                )
              }
            />
          );
        })}
      </MessageLog>

      <Composer
        draft={chat.draft}
        onDraft={chat.setDraft}
        onKeyDown={chat.onKeyDown}
        onSubmit={() => void chat.send()}
        canSend={chat.canSend}
        sendError={chat.sendError}
        toolsLine={thread.toolsLine}
        webSearch={thread.webSearch}
        web={chat.web}
        onWeb={chat.setWeb}
        placeholder="Ask about the code, past decisions, or start planning a change"
      />
      </div>
    </div>
  );
}
