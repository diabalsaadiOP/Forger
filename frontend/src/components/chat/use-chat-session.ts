"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ChatMessage, ChatSource, ToolCall } from "@/lib/api/types";
import { ChatRequestError, streamChat } from "@/lib/chat-live";
import { chunkText, pause, webReply } from "@/lib/chat-stream";

export const MAX_MESSAGE = 4000;
export type LiveMessage = ChatMessage & { failed?: string }; // failed: why the reply broke off

type Options = {
  initial: ChatMessage[];
  /** Present when the page talks to the real backend; absent in mock mode. */
  live?: { apiUrl: string };
  /** Set for a project chat; absent for the workspace chat. */
  projectId?: string;
  /** The JSON body of the POST, built when a message is sent. */
  buildBody: (text: string, webSearch: boolean) => object;
  speaker: () => string;
  /** Shown in mock mode. */
  mockReply: { toolCalls: ToolCall[]; text: string; sources: ChatSource[] };
  /** Called once the server has started answering (the request was accepted). */
  onAccepted?: () => void;
  /** Called once a reply has completed (the conversation is saved), with the exchange; the page refreshes its history from it. */
  onFinished?: (turn: { question: string; answer: string }) => void;
};

/** The state and the streaming of a chat screen, shared by the project chat and the workspace chat. */
export function useChatSession({ initial, live, projectId, buildBody, speaker, mockReply, onAccepted, onFinished }: Options) {
  const [messages, setMessages] = useState<LiveMessage[]>(initial);
  const [sendError, setSendError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [web, setWeb] = useState(false); // "Search the web for this message": asked per message, never remembered
  const controller = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const generation = useRef(0); // bumped by reset(): a reply that started before it must not touch the new chat
  const counter = useRef(initial.length);
  const endRef = useRef<HTMLDivElement>(null);
  const touched = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort(); // leaving the page stops the request
    };
  }, []);

  useEffect(() => {
    if (touched.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  async function sendMock(text: string, spk: string, id: number, webSearch: boolean) {
    const answer = webSearch ? webReply : mockReply;
    const gen = generation.current;
    const stale = () => !alive.current || generation.current !== gen;
    try {
      await pause(500); // model "thinking" before the first token
      if (stale()) return;
      const reply: ChatMessage = { id: `a${id}`, role: "assistant", text: "", speaker: spk, toolCalls: answer.toolCalls };
      setMessages((m) => [...m, reply]);
      for (const chunk of chunkText(answer.text)) {
        await pause(35);
        if (stale()) return;
        setMessages((m) => m.map((x) => (x.id === reply.id ? { ...x, text: x.text + chunk } : x)));
      }
      setMessages((m) => m.map((x) => (x.id === reply.id ? { ...x, sources: answer.sources } : x)));
      onFinished?.({ question: text, answer: answer.text });
    } finally {
      if (!stale()) setStreaming(false);
    }
  }

  async function sendLive(text: string, spk: string, id: number, apiUrl: string, webSearch: boolean) {
    const gen = generation.current;
    const stale = () => !alive.current || generation.current !== gen;
    const replyId = `a${id}`;
    const patch = (fn: (m: LiveMessage) => LiveMessage) =>
      setMessages((all) => {
        if (!all.some((x) => x.id === replyId)) return [...all, fn({ id: replyId, role: "assistant", text: "", speaker: spk })];
        return all.map((x) => (x.id === replyId ? fn(x) : x));
      });
    const ctl = new AbortController();
    controller.current = ctl;
    let finished = false;
    let accepted = false;
    let answered: string | undefined;
    try {
      for await (const e of streamChat({ apiUrl, projectId, body: buildBody(text, webSearch), signal: ctl.signal })) {
        if (stale()) return;
        if (!accepted) {
          accepted = true;
          onAccepted?.();
        }
        if (e.type === "token") patch((m) => ({ ...m, text: m.text + e.text }));
        else if (e.type === "tool_call") patch((m) => ({ ...m, toolCalls: [...(m.toolCalls ?? []), e.call] }));
        else if (e.type === "done") {
          finished = true;
          answered = e.message.text;
          patch((m) => ({ ...m, ...e.message, id: replyId, speaker: e.message.speaker ?? m.speaker, toolCalls: e.message.toolCalls ?? m.toolCalls }));
        } else {
          finished = true;
          patch((m) => ({ ...m, failed: e.message }));
        }
      }
      if (!finished) patch((m) => ({ ...m, failed: "The connection closed before the reply finished." }));
      else if (answered !== undefined) onFinished?.({ question: text, answer: answered });
    } catch (e) {
      if (ctl.signal.aborted || stale()) return;
      if (e instanceof ChatRequestError) {
        // Nothing was sent: take the optimistic message back and give the text back to the box.
        setMessages((all) => all.filter((x) => x.id !== `u${id}`));
        setDraft(text);
        setWeb(webSearch);
        setSendError(e.message);
      } else {
        patch((m) => ({ ...m, failed: "The connection dropped." }));
      }
    } finally {
      if (!stale()) setStreaming(false);
    }
  }

  async function send(retryText?: string) {
    const text = (retryText ?? draft).trim();
    if (!text || streaming) return;
    touched.current = true;
    const id = ++counter.current;
    const spk = speaker();
    const webSearch = web;
    setDraft("");
    setWeb(false);
    setSendError(null);
    setStreaming(true);
    setMessages((m) => [...m, { id: `u${id}`, role: "user", text }]);
    await (live ? sendLive(text, spk, id, live.apiUrl, webSearch) : sendMock(text, spk, id, webSearch));
  }

  /** Drops the broken reply and its question, then asks again. */
  function retry(replyIndex: number) {
    const question = messages[replyIndex - 1];
    if (question?.role !== "user") return;
    setMessages((all) => all.filter((_, i) => i < replyIndex - 1 || i > replyIndex));
    void send(question.text);
  }

  /** Empties the conversation (the workspace "New chat"); a reply in flight is stopped. */
  const reset = useCallback(() => {
    generation.current++;
    controller.current?.abort();
    setMessages([]);
    setSendError(null);
    setStreaming(false);
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  const last = messages.length - 1;
  return {
    messages,
    draft,
    setDraft,
    web,
    setWeb,
    streaming,
    sendError,
    send,
    retry,
    reset,
    onKeyDown,
    endRef,
    last,
    canSend: draft.trim().length > 0 && !streaming,
    waitingForFirstToken: streaming && messages[last]?.role === "user",
  };
}
