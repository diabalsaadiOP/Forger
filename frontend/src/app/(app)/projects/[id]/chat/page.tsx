import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { api } from "@/lib/api";
import { NEW_THREAD, openChat, parseThreadParam } from "@/lib/chat-history";
import { Chat } from "./chat";

async function ProjectChat({ params, searchParams }: Pick<PageProps<"/projects/[id]/chat">, "params" | "searchParams">) {
  await connection(); // the mock builds relative timestamps; real data is request-time too
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const param = parseThreadParam(query.thread);
  const latest = await api.getChat(id);
  if (!latest) notFound();
  const [threads, projects] = await Promise.all([api.listProjectChatThreads(id), api.listProjects()]);
  const asked = param && param !== NEW_THREAD ? await api.getChatThreadById(id, param) : null;
  const open = openChat(param, !!asked, threads);
  const shown = asked ?? latest;
  const thread = open.mode === "new" ? { ...shown, messages: [], title: "New chat" } : shown;
  // The browser talks to the backend directly for the stream, so it needs the API base URL (the backend allows it through CORS).
  const live = process.env.FORGER_API_MODE === "http" ? { apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000" } : undefined;
  return <Chat key={`${open.mode}:${open.selectedId ?? ""}`} thread={thread} threads={threads} open={open} projects={projects.map((p) => ({ id: p.id, name: p.name }))} live={live} />;
}

export default function ChatPage({ params, searchParams }: PageProps<"/projects/[id]/chat">) {
  return (
    <Suspense fallback={<div aria-hidden className="h-96 animate-pulse rounded-lg border border-border bg-panel" />}>
      <ProjectChat params={params} searchParams={searchParams} />
    </Suspense>
  );
}
