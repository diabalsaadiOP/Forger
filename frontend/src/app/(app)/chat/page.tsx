import { connection } from "next/server";
import { Suspense } from "react";
import { api } from "@/lib/api";
import { NEW_THREAD, openChat, parseThreadParam } from "@/lib/chat-history";
import { WorkspaceChat } from "./workspace-chat";

async function WorkspaceChatLoader({ searchParams }: Pick<PageProps<"/chat">, "searchParams">) {
  await connection();
  const param = parseThreadParam((await searchParams).thread);
  const threads = await api.listChatThreads();
  const asked = param && param !== NEW_THREAD ? await api.getWorkspaceChatThread(param) : null;
  const open = openChat(param, !!asked, threads);
  const latest = asked ?? (await api.getWorkspaceChat());
  const thread = open.mode === "new" ? { ...latest, messages: [], title: "New chat" } : latest;
  // The browser talks to the backend directly for the stream, so it needs the API base URL (the backend allows it through CORS).
  const live = process.env.FORGER_API_MODE === "http" ? { apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000" } : undefined;
  return <WorkspaceChat key={`${open.mode}:${open.selectedId ?? ""}`} thread={thread} threads={threads} open={open} live={live} />;
}

export default function WorkspaceChatPage({ searchParams }: PageProps<"/chat">) {
  return (
    <Suspense fallback={<div aria-hidden className="h-96 animate-pulse rounded-lg border border-border bg-panel" />}>
      <WorkspaceChatLoader searchParams={searchParams} />
    </Suspense>
  );
}
