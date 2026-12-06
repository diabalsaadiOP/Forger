"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import type { ChatMessage, ChatThread, RunRole } from "@/lib/api/types";
import { cannedReply, pause, streamText } from "@/lib/chat-stream";

const MAX_MESSAGE = 4000;
const select = "rounded-[7px] border border-border2 bg-panel px-2 py-[7px] text-text";
const mono = "font-mono text-xs";

/** Renders `code` spans in the accent mono style; the rest stays plain text. */
function Inline({ text }: { text: string }) {
  return text.split(/(`[^`]+`)/).map((part, i) =>
    part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
      <span key={i} className="font-mono text-[12.5px] text-accenttext">
        {part.slice(1, -1)}
      </span>
    ) : (
      part
    ),
  );
}

function ToolCalls({ calls }: { calls: NonNullable<ChatMessage["toolCalls"]> }) {
  return (
    <details className="group rounded-[9px] border border-border bg-panel px-3.5 py-2.5 text-[13px]">
      <summary className="cursor-pointer text-text3 focus-visible:outline-2 focus-visible:outline-accent">
        {calls.length} tool {calls.length === 1 ? "call" : "calls"} ·{" "}
        {calls.map((c, i) => (
          <span key={c.name}>
            {i > 0 && ", "}
            <span className={mono}>{c.name}</span>
          </span>
        ))}
      </summary>
      <ul className="m-0 mt-2.5 flex list-none flex-col gap-1.5 border-t border-divider p-0 pt-2.5">
        {calls.map((c) => (
          <li key={c.name} className={`${mono} flex flex-col gap-0.5 break-words text-text3`}>
            <span>
              <span className="text-accenttext">{c.name}</span>({c.input})
            </span>
            <span className="text-muted">→ {c.result}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Assistant({ message, runHref, streaming }: { message: ChatMessage; runHref?: string; streaming: boolean }) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2 text-[12.5px] text-muted">
        <span aria-hidden className="flex size-[22px] items-center justify-center rounded-md bg-accentbg text-[11px] font-bold text-accent">
          {message.speaker?.[0]}
        </span>
        {message.speaker}
      </div>
      {message.toolCalls && message.toolCalls.length > 0 && <ToolCalls calls={message.toolCalls} />}
      <div className="flex flex-col gap-2.5 break-words leading-[1.65] text-text2">
        {message.text.split("\n\n").map((p, i) => (
          <p key={i} className="m-0 whitespace-pre-wrap">
            <Inline text={p} />
            {streaming && <span aria-hidden className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-accent" />}
          </p>
        ))}
      </div>
      {message.sources && message.sources.length > 0 && (
        <ul aria-label="Sources" className="m-0 flex list-none flex-wrap gap-2 p-0">
          {message.sources.map((s) => (
            <li key={s}>
              <Chip>Source · {s}</Chip>
            </li>
          ))}
        </ul>
      )}
      {runHref && (
        <div>
          <Link href={runHref} className="inline-flex h-[34px] items-center rounded-[7px] border border-accent px-3 text-[13px] font-medium text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            Start a run from this
          </Link>
        </div>
      )}
    </div>
  );
}

export function Chat({ thread }: { thread: ChatThread }) {
  const [messages, setMessages] = useState<ChatMessage[]>(thread.messages);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [role, setRole] = useState<RunRole>(thread.defaultRole);
  const [modelId, setModelId] = useState(thread.defaultModelId);
  const alive = useRef(true);
  const counter = useRef(thread.messages.length);
  const endRef = useRef<HTMLDivElement>(null);
  const touched = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (touched.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const canSend = draft.trim().length > 0 && !streaming;

  async function send() {
    const text = draft.trim();
    if (!text || streaming) return;
    touched.current = true;
    const speaker = `${thread.roles.find((r) => r.role === role)?.label} · ${thread.models.find((m) => m.id === modelId)?.label.split(" · ")[0]}`;
    const id = ++counter.current;
    setDraft("");
    setStreaming(true);
    setMessages((m) => [...m, { id: `u${id}`, role: "user", text }]);
    try {
      await pause(500); // model "thinking" before the first token
      if (!alive.current) return;
      const reply: ChatMessage = { id: `a${id}`, role: "assistant", text: "", speaker, toolCalls: cannedReply.toolCalls };
      setMessages((m) => [...m, reply]);
      for await (const chunk of streamText(cannedReply.text)) {
        if (!alive.current) return;
        setMessages((m) => m.map((x) => (x.id === reply.id ? { ...x, text: x.text + chunk } : x)));
      }
      setMessages((m) => m.map((x) => (x.id === reply.id ? { ...x, sources: cannedReply.sources } : x)));
    } finally {
      if (alive.current) setStreaming(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  const last = messages.length - 1;
  const waitingForFirstToken = streaming && messages[last]?.role === "user";

  return (
    <div className="-mx-5 -my-8 flex min-h-screen min-w-0 flex-col md:-mx-10">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 md:px-8">
        <div className="min-w-0">
          <div className="text-[12.5px] text-muted">{thread.project.name}</div>
          <h1 className="m-0 mt-0.5 text-[17px] font-semibold">{thread.title}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Role
            <select value={role} onChange={(e) => setRole(e.target.value as RunRole)} className={select}>
              {thread.roles.map((r) => (
                <option key={r.role} value={r.role}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Model
            <select value={modelId} onChange={(e) => setModelId(e.target.value)} className={select}>
              {thread.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <span className="flex items-center rounded-[7px] border border-border2 px-2.5 text-[12.5px] text-text3">Persona · {thread.project.persona.name}</span>
        </div>
      </header>

      <div role="log" aria-label="Conversation" aria-live="polite" aria-busy={streaming} className="mx-auto flex w-full max-w-[860px] grow flex-col gap-[22px] px-5 py-7 md:px-8">
        {messages.length === 0 && <p className="m-0 text-[13px] text-muted">No messages yet. Ask about the code, past decisions, or start planning a change.</p>}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={m.id} className="max-w-[80%] self-end whitespace-pre-wrap break-words rounded-[12px_12px_4px_12px] border border-border2 bg-active px-4 py-3 leading-[1.55]">
              {m.text}
            </div>
          ) : (
            <Assistant
              key={m.id}
              message={m}
              streaming={streaming && i === last}
              runHref={streaming && i === last ? undefined : `/projects/${thread.project.id}/runs/new?request=${encodeURIComponent((messages[i - 1]?.text ?? m.text).slice(0, MAX_MESSAGE))}`}
            />
          ),
        )}
        {waitingForFirstToken && <p className="m-0 text-[13px] text-muted">Thinking…</p>}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        className="sticky bottom-0 mx-auto w-full max-w-[860px] bg-bg px-5 pb-7 md:px-8"
      >
        <div className="flex flex-col gap-2.5 rounded-xl border border-border2 bg-panel px-3.5 py-3">
          <label htmlFor="msg" className="sr-only">
            Message
          </label>
          <textarea
            id="msg"
            rows={2}
            maxLength={MAX_MESSAGE}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Ask about the code, past decisions, or start planning a change"
            className="resize-none border-0 bg-transparent p-0.5 leading-normal text-text outline-none placeholder:text-muted"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted">{thread.toolsLine}</span>
            <Button type="submit" disabled={!canSend} className="h-[34px]! rounded-lg disabled:opacity-60">
              Send
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
