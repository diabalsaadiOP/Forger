"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { defaultSaveProject, saveRequest } from "@/lib/chat-save";
import { saveChatAction, type SaveResult } from "@/app/(app)/chat/save-actions";

/** "Save to a project": nothing is saved until the user picks a project and presses Save. */
export function SaveToProject({ messageId, projects, defaultProjectId }: { messageId: string; projects: { id: string; name: string }[]; defaultProjectId?: string }) {
  const [open, setOpen] = useState(false);
  const [projectId, setProjectId] = useState(defaultSaveProject(projects, defaultProjectId));
  const [result, setResult] = useState<SaveResult>();
  const [pending, start] = useTransition();
  const request = saveRequest(messageId, projectId);
  const small = "h-8 px-3 text-[13px]";

  if (result?.saved)
    return (
      <p role="status" className="m-0 text-[13px] text-good">
        <span aria-hidden>✓ </span>
        Saved to {result.saved.projectName}.{" "}
        <Link href={`/projects/${encodeURIComponent(result.saved.projectId)}/foundation`} className="text-accenttext underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent">
          Open its Foundation page
        </Link>
      </p>
    );
  if (!open)
    return (
      <div>
        <Button variant="secondary" onClick={() => setOpen(true)} className={`${small} font-normal`} disabled={projects.length === 0}>
          Save to a project
        </Button>
      </div>
    );
  return (
    <div className="flex flex-col gap-2 rounded-[9px] border border-border bg-panel px-3.5 py-3">
      <label className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
        Project
        <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="rounded-[7px] border border-border2 bg-field px-2 py-1.5 text-text">
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!request || pending}
          onClick={() => request && start(async () => setResult(await saveChatAction(request.messageId, request.projectId)))}
          className={`${small} disabled:opacity-60`}
        >
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button variant="secondary" disabled={pending} onClick={() => { setOpen(false); setResult(undefined); }} className={`${small} font-normal`}>
          Don&apos;t save
        </Button>
      </div>
      {result?.error && (
        <span role="alert" className="text-[12.5px] text-bad">
          {result.error}
        </span>
      )}
    </div>
  );
}
