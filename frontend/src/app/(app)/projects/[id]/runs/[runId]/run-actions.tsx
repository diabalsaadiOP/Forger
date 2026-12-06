"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { cancelRunAction, decideRunAction, type ActionState } from "./actions";

/** Footer of the plan panel: optional note, Approve, Send back. The note is the reason when sending back. */
export function ApprovalFooter({ projectId, runId }: { projectId: string; runId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(decideRunAction.bind(null, projectId, runId), {});

  return (
    <form action={action} className="mt-auto flex flex-col gap-3 border-t border-border bg-warn/3 px-5 py-4">
      <label htmlFor="note" className="text-[13px] text-muted">
        Note to the next stage (optional)
      </label>
      <input
        id="note"
        name="note"
        defaultValue={state.note}
        placeholder="e.g. keep the migration reversible"
        aria-invalid={state.error ? true : undefined}
        aria-describedby={state.error ? "note-error note-help" : "note-help"}
        className={`rounded-md border bg-bg2 px-3 py-2.5 text-text ${state.error ? "border-bad" : "border-border2"}`}
      />
      {state.error && (
        <span id="note-error" role="alert" className="text-[12.5px] text-bad">
          {state.error}
        </span>
      )}
      <span id="note-help" className="text-[12.5px] text-muted">
        Required when sending back: say what the architect should change.
      </span>
      <div className="flex flex-wrap gap-2.5">
        <Button type="submit" name="intent" value="approve" disabled={pending} className="h-10 px-[18px] disabled:opacity-60">
          Approve and start Dev
        </Button>
        <Button type="submit" name="intent" value="reject" variant="secondary" disabled={pending} className="h-10 disabled:opacity-60">
          Send back to Architect
        </Button>
      </div>
    </form>
  );
}

export function CancelRunButton({ projectId, runId }: { projectId: string; runId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(cancelRunAction.bind(null, projectId, runId), {});
  return (
    <form action={action} className="flex flex-col items-end gap-1.5">
      <Button type="submit" variant="secondary" disabled={pending} className="h-9 px-3.5 font-normal text-text3 disabled:opacity-60">
        {pending ? "Cancelling…" : "Cancel run"}
      </Button>
      {state.error && (
        <span role="alert" className="text-[12.5px] text-bad">
          {state.error}
        </span>
      )}
    </form>
  );
}

export function CopyBranchButton({ branch }: { branch: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="secondary"
      onClick={async () => {
        // shortcut: clipboard failures (insecure context, denied permission) are ignored, add a visible fallback if users hit it
        await navigator.clipboard.writeText(branch).then(() => setCopied(true), () => {});
      }}
    >
      {copied ? "Copied" : "Copy branch name"}
    </Button>
  );
}
