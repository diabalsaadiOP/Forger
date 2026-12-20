"use client";

import Link from "next/link";
import { useState } from "react";
import { AssistantMessage, Composer, MessageLog, selectClass, UserMessage } from "@/components/chat/chat-parts";
import { ChatHistory } from "@/components/chat/history";
import { useChatHistory } from "@/components/chat/use-chat-history";
import { useChatSession } from "@/components/chat/use-chat-session";
import type { ThreadSummary, WorkspaceChatThread } from "@/lib/api/types";
import type { OpenChat } from "@/lib/chat-history";
import { workspaceReply } from "@/lib/chat-stream";

const EXAMPLES = [
  "Did any project already decide on session idle timeouts?",
  "Which projects do we have, and what are they doing now?",
  "What did the latest runs change across projects?",
  "Which decisions are recorded in the knowledge graph?",
];

export function WorkspaceChat({ thread, threads, open, live }: { thread: WorkspaceChatThread; threads: ThreadSummary[]; open: OpenChat; live?: { apiUrl: string } }) {
  const [modelId, setModelId] = useState(thread.defaultModelId);
  const [scope, setScope] = useState(""); // "": all projects
  const history = useChatHistory({ basePath: "/chat", projectId: null, open, live: !!live });
  const chat = useChatSession({
    initial: thread.messages,
    live,
    buildBody: (text, webSearch) => history.withTarget({ modelId, text, ...(scope ? { projectId: scope } : {}), ...(webSearch ? { webSearch: true } : {}) }),
    speaker: () => `Workspace · ${thread.models.find((m) => m.id === modelId)?.label.split(" · ")[0]}`,
    mockReply: workspaceReply,
    onAccepted: history.onAccepted,
    onFinished: history.onFinished,
  });
  const { messages, last, streaming } = chat;
  const title = messages.find((m) => m.role === "user")?.text.slice(0, 80) ?? "New chat";

  function fillExample(text: string) {
    chat.setDraft(text);
    document.getElementById("msg")?.focus();
  }

  return (
    <div className="-mx-5 -my-8 flex min-h-screen min-w-0 flex-col md:-mx-10 md:flex-row">
      <ChatHistory threads={threads} selectedId={open.selectedId} basePath="/chat" isNew={open.mode === "new"} />
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
      {open.notFound && (
        <p role="status" className="m-0 border-b border-border bg-warn/3 px-5 py-2 text-[13px] text-text2 md:px-8">
          That chat was not found.
        </p>
      )}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 md:px-8">
        <div className="min-w-0">
          <div className="text-[12.5px] text-muted">Workspace</div>
          <h1 className="m-0 mt-0.5 truncate text-[17px] font-semibold">{title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Scope
            <select value={scope} onChange={(e) => setScope(e.target.value)} className={selectClass}>
              <option value="">All projects</option>
              {thread.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          {scope && (
            <Link href={`/projects/${encodeURIComponent(scope)}/chat`} className="rounded-[7px] border border-border2 px-2.5 py-[7px] text-[13px] text-accenttext focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              Open project chat
            </Link>
          )}
        </div>
      </header>

      <MessageLog streaming={streaming} thinking={chat.waitingForFirstToken} endRef={chat.endRef}>
        {messages.length === 0 && (
          <div className="flex flex-col gap-3">
            <p className="m-0 text-[13px] text-muted">Ask anything. Answers draw on the knowledge graph of your projects (runs, decisions and artifacts) and show where each part came from.</p>
            <ul aria-label="Example questions" className="m-0 flex list-none flex-wrap gap-2 p-0">
              {EXAMPLES.map((q) => (
                <li key={q}>
                  <button
                    type="button"
                    onClick={() => fillExample(q)}
                    className="rounded-[9px] border border-border2 bg-panel px-3 py-2 text-left text-[13px] text-text2 hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <UserMessage key={m.id} text={m.text} />
          ) : (
            <AssistantMessage key={m.id} message={m} index={i} streaming={streaming && i === last} save={{ projects: thread.projects, defaultProjectId: scope || undefined }} onRetry={m.failed && !streaming ? () => chat.retry(i) : undefined} />
          ),
        )}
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
        placeholder="Ask about your projects, runs and decisions"
      />
      </div>
    </div>
  );
}
