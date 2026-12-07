import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { api } from "@/lib/api";
import { Chat } from "./chat";

async function ProjectChat({ params }: { params: Promise<{ id: string }> }) {
  await connection(); // the mock builds relative timestamps; real data is request-time too
  const { id } = await params;
  const thread = await api.getChat(id);
  if (!thread) notFound();
  // The browser talks to the backend directly for the stream, so it needs the API base URL (the backend allows it through CORS).
  const live = process.env.FORGER_API_MODE === "http" ? { apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000" } : undefined;
  return <Chat thread={thread} live={live} />;
}

export default function ChatPage({ params }: PageProps<"/projects/[id]/chat">) {
  return (
    <Suspense fallback={<div aria-hidden className="h-96 animate-pulse rounded-lg border border-border bg-panel" />}>
      <ProjectChat params={params} />
    </Suspense>
  );
}
