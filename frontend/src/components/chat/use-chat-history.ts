"use client";

import { useRouter } from "next/navigation";
import { useRef } from "react";
import { recordMockTurnAction } from "@/app/(app)/chat/mock-actions";
import { NEW_THREAD, withConversation, type OpenChat } from "@/lib/chat-history";

/**
 * Ties a chat screen to its history: which conversation a message goes to, and what happens when a reply completes
 * (the list is refreshed; a new chat then becomes the latest one and is shown as selected).
 */
export function useChatHistory({ basePath, projectId, open, live }: { basePath: string; projectId: string | null; open: OpenChat; live: boolean }) {
  const router = useRouter();
  const fresh = useRef(open.mode === "new"); // the next message starts a new conversation
  return {
    withTarget<T extends object>(body: T) {
      return withConversation(body, { fresh: fresh.current, conversationId: open.conversationId });
    },
    onAccepted() {
      fresh.current = false;
    },
    async onFinished({ question, answer }: { question: string; answer: string }) {
      if (!live) await recordMockTurnAction(projectId, fresh.current ? NEW_THREAD : open.conversationId, question, answer); // mock mode never calls onAccepted, so `fresh` is still what the message was sent with
      fresh.current = false;
      if (open.mode === "new") router.replace(basePath); // no ?thread: the latest, which is this chat now
      else router.refresh();
    },
  };
}
