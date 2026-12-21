"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { SectionLabel } from "@/components/ui/section-label";
import { confirmationMatches } from "@/lib/project-input";
import { deleteProjectAction, type DeleteProjectState } from "./actions";

export function DangerZone({ projectId, name, inProgress, localPath }: { projectId: string; name: string; inProgress: boolean; localPath?: string }) {
  const [state, action, pending] = useActionState<DeleteProjectState, FormData>(deleteProjectAction.bind(null, projectId), {});
  const [typed, setTyped] = useState("");
  const matches = confirmationMatches(typed, name);

  return (
    <Panel as="section" aria-labelledby="danger-zone" className="flex flex-col gap-3 border-bad/50 px-5 py-[18px]">
      <SectionLabel>
        <span id="danger-zone" className="text-bad">
          Danger zone
        </span>
      </SectionLabel>
      <p className="m-0 text-[13.5px]">
        Deleting this project removes its runs, chats, project settings, repository token and the graph knowledge of this project. Team settings and other projects stay.
        {inProgress ? " Runs in progress will be cancelled." : ""} This cannot be undone.
      </p>
      {localPath && (
        <p className="m-0 text-[13.5px]">
          Its local folder is kept: <span className="break-all font-mono">{localPath}</span>.
        </p>
      )}
      <form action={action} className="flex flex-wrap items-end gap-2.5">
        <label className="flex min-w-0 flex-[999_1_320px] flex-col gap-1.5 text-[13px] text-muted">
          <span>
            Type <strong className="break-all font-mono text-text">{name}</strong> to confirm
          </span>
          <input
            name="confirm"
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={state.error ? "delete-error" : undefined}
            className="min-w-0 rounded-md border border-border2 bg-bg2 px-3 py-2.5 text-text"
          />
        </label>
        <Button type="submit" disabled={!matches || pending} className="h-10 rounded-md bg-bad font-semibold text-onaccent disabled:cursor-not-allowed disabled:opacity-50">
          {pending ? "Deleting…" : "Delete project"}
        </Button>
      </form>
      {state.error && (
        <span id="delete-error" role="alert" className="text-[12.5px] text-bad">
          {state.error}
        </span>
      )}
    </Panel>
  );
}
