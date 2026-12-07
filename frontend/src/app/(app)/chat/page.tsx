import { connection } from "next/server";
import { Suspense } from "react";
import { api } from "@/lib/api";
import { WorkspaceChat } from "./workspace-chat";

async function WorkspaceChatLoader() {
  await connection();
  const thread = await api.getWorkspaceChat();
  // The browser talks to the backend directly for the stream, so it needs the API base URL (the backend allows it through CORS).
  const live = process.env.FORGER_API_MODE === "http" ? { apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000" } : undefined;
  return <WorkspaceChat thread={thread} live={live} />;
}

export default function WorkspaceChatPage() {
  return (
    <Suspense fallback={<div aria-hidden className="h-96 animate-pulse rounded-lg border border-border bg-panel" />}>
      <WorkspaceChatLoader />
    </Suspense>
  );
}
