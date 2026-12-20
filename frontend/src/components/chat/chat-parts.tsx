"use client";

import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { Button } from "@/components/ui/button";
import type { ChatMessage } from "@/lib/api/types";
import { MAX_MESSAGE, type LiveMessage } from "./use-chat-session";
import { canSaveToProject } from "@/lib/chat-save";
import { CitedText, Sources } from "./sources";
import { SaveToProject } from "./save-to-project";

export const selectClass = "rounded-[7px] border border-border2 bg-panel px-2 py-[7px] text-text";
const mono = "font-mono text-xs";

export function ToolCalls({ calls }: { calls: NonNullable<ChatMessage["toolCalls"]> }) {
  return (
    <details className="group rounded-[9px] border border-border bg-panel px-3.5 py-2.5 text-[13px]">
      <summary className="cursor-pointer text-text3 focus-visible:outline-2 focus-visible:outline-accent">
        {calls.length} tool {calls.length === 1 ? "call" : "calls"} ·{" "}
        {calls.map((c, i) => (
          <span key={i}>
            {i > 0 && ", "}
            <span className={mono}>{c.name}</span>
          </span>
        ))}
      </summary>
      <ul className="m-0 mt-2.5 flex list-none flex-col gap-1.5 border-t border-divider p-0 pt-2.5">
        {calls.map((c, i) => (
          <li key={i} className={`${mono} flex flex-col gap-0.5 break-words text-text3`}>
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

/** An assistant message: speaker, tool calls, text with `[n]` citations, a retry box when it broke off, and its sources. `extra` goes last. */
export function AssistantMessage({ message, index, streaming, onRetry, extra, save }: { message: LiveMessage; index: number; streaming: boolean; onRetry?: () => void; extra?: ReactNode; save?: { projects: { id: string; name: string }[]; defaultProjectId?: string } }) {
  const scope = String(index);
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
            <CitedText text={p} sources={message.sources} scope={scope} />
            {streaming && <span aria-hidden className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-accent" />}
          </p>
        ))}
      </div>
      {message.failed && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-bad bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
          <span>Reply failed: {message.failed}</span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="rounded-[7px] border border-bad px-2.5 py-1 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              Retry
            </button>
          )}
        </div>
      )}
      <Sources sources={message.sources} scope={scope} />
      {save && canSaveToProject(message, streaming) && <SaveToProject messageId={message.id} projects={save.projects} defaultProjectId={save.defaultProjectId} />}
      {extra}
    </div>
  );
}

export function UserMessage({ text }: { text: string }) {
  return <div className="max-w-[80%] self-end whitespace-pre-wrap break-words rounded-[12px_12px_4px_12px] border border-border2 bg-active px-4 py-3 leading-[1.55]">{text}</div>;
}

/** The scrolling conversation area. */
export function MessageLog({ streaming, thinking, endRef, children }: { streaming: boolean; thinking: boolean; endRef: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  return (
    <div role="log" aria-label="Conversation" aria-live="polite" aria-busy={streaming} className="mx-auto flex w-full max-w-[860px] grow flex-col gap-[22px] px-5 py-7 md:px-8">
      {children}
      {thinking && <p className="m-0 text-[13px] text-muted">Thinking…</p>}
      <div ref={endRef} />
    </div>
  );
}

export function Composer(p: {
  draft: string;
  onDraft: (v: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onSubmit: () => void;
  canSend: boolean;
  sendError: string | null;
  toolsLine: string;
  placeholder: string;
  /** Present when the thread reports web search; the checkbox is shown only when it is available. */
  webSearch?: { available: boolean };
  web?: boolean;
  onWeb?: (v: boolean) => void;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        p.onSubmit();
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
          value={p.draft}
          onChange={(e) => p.onDraft(e.target.value)}
          onKeyDown={p.onKeyDown}
          placeholder={p.placeholder}
          aria-describedby={p.sendError ? "send-error" : undefined}
          className="resize-none border-0 bg-transparent p-0.5 leading-normal text-text outline-none placeholder:text-muted"
        />
        {p.sendError && (
          <p id="send-error" role="alert" className="m-0 text-[13px] text-bad">
            {p.sendError}
          </p>
        )}
        {p.webSearch?.available ? (
          <label className="flex w-fit items-center gap-2 text-[13px] text-text2">
            <input type="checkbox" checked={!!p.web} onChange={(e) => p.onWeb?.(e.target.checked)} className="size-4 accent-accent" />
            Search the web for this message
          </label>
        ) : (
          p.webSearch && <span className="text-xs text-muted">Web search is off (no search key).</span>
        )}
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted">{p.toolsLine}</span>
          <Button type="submit" disabled={!p.canSend} className="h-[34px]! rounded-lg disabled:opacity-60">
            Send
          </Button>
        </div>
      </div>
    </form>
  );
}
