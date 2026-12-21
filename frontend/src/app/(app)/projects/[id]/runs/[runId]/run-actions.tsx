"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import type { FoundationQuestion } from "@/lib/api/types";
import { MAX_ANSWER } from "@/lib/foundation";
import { answerRunAction, cancelRunAction, decideRunAction, resumeRunAction, type ActionState } from "./actions";

/** Footer of the plan panel or a foundation document panel: optional note, Approve, Send back. The note is the reason when sending back. */
export function ApprovalFooter({ projectId, runId, subject = "plan" }: { projectId: string; runId: string; subject?: "plan" | "document" }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(decideRunAction.bind(null, projectId, runId, subject), {});
  const doc = subject === "document";

  return (
    <form action={action} className="mt-auto flex flex-col gap-3 border-t border-border bg-warn/3 px-5 py-4">
      <label htmlFor="note" className="text-[13px] text-muted">
        {doc ? "Note (optional)" : "Note to the next stage (optional)"}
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
        {doc ? "Required when sending back: say what should change in the document." : "Required when sending back: say what the architect should change."}
      </span>
      <div className="flex flex-wrap gap-2.5">
        <Button type="submit" name="intent" value="approve" disabled={pending} className="h-10 px-[18px] disabled:opacity-60">
          {doc ? "Approve document" : "Approve and start Dev"}
        </Button>
        <Button type="submit" name="intent" value="reject" variant="secondary" disabled={pending} className="h-10 disabled:opacity-60">
          {doc ? "Send back" : "Send back to Architect"}
        </Button>
      </div>
    </form>
  );
}

/** One labelled textarea per interview question. "Skip" sends no answers: the server records each as "I don't know". */
export function AnswersForm({ projectId, runId, questions }: { projectId: string; runId: string; questions: FoundationQuestion[] }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(answerRunAction.bind(null, projectId, runId), {});
  return (
    <form action={action} className="flex flex-col gap-4 border-t border-border px-5 py-4">
      {questions.map((q) => (
        <div key={q.id} className="flex flex-col gap-1.5">
          <label htmlFor={`answer-${q.id}`} className="text-[13.5px] font-medium text-text">
            {q.text}
          </label>
          <span id={`why-${q.id}`} className="text-[12.5px] text-muted">
            Why we ask: {q.why}
          </span>
          <textarea
            id={`answer-${q.id}`}
            name={`answer-${q.id}`}
            rows={4}
            defaultValue={state.answers?.[q.id]}
            maxLength={MAX_ANSWER}
            aria-describedby={`why-${q.id}`}
            className="rounded-md border border-border2 bg-field px-3 py-2.5 text-text focus-visible:outline-2 focus-visible:outline-accent"
          />
        </div>
      ))}
      {state.error && (
        <span role="alert" className="text-[12.5px] text-bad">
          {state.error}
        </span>
      )}
      <p className="m-0 text-[12.5px] leading-normal text-muted">
        &quot;Send answers&quot;: if Forger is still under 90% sure, it asks again, and keeps asking until it is 90% sure or you continue. &quot;Continue to the next step&quot; moves on now with whatever you typed.
      </p>
      <div className="flex flex-wrap gap-2.5">
        <Button type="submit" name="intent" value="send" disabled={pending} className="h-10 px-[18px] disabled:opacity-60">
          {pending ? "Sending…" : "Send answers"}
        </Button>
        <Button type="submit" name="intent" value="continue" variant="secondary" disabled={pending} className="h-10 disabled:opacity-60">
          Continue to the next step
        </Button>
      </div>
    </form>
  );
}

/** Resume a failed or cancelled run: it continues where it stopped, nothing starts over. */
export function ResumeRunButton({ projectId, runId }: { projectId: string; runId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(resumeRunAction.bind(null, projectId, runId), {});
  return (
    <form action={action} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending} className="disabled:opacity-60">
          {pending ? "Resuming…" : "Resume run"}
        </Button>
        <span className="text-[13px] text-text3">Continues where it stopped; nothing starts over.</span>
      </div>
      {state.error && (
        <span role="alert" className="text-[12.5px] text-bad">
          {state.error}
        </span>
      )}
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

/** Copies a command line (for example the merge command of a local project's branch). */
export function CopyCommandButton({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="secondary"
      className="h-8 px-3 text-[13px]"
      onClick={async () => {
        // shortcut: clipboard failures are ignored, as in CopyBranchButton
        await navigator.clipboard.writeText(command).then(() => setCopied(true), () => {});
      }}
    >
      {copied ? "Copied" : "Copy command"}
    </Button>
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
