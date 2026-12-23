"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { LiveJob } from "@/lib/api/types";
import { canUndo, changeTotals, OUTCOME_LABEL, pollMs } from "@/lib/live-edit";
import { stashRunRequest } from "@/lib/run-handoff";
import { DiffView } from "./diff-view";
import { liveEditsAction, startLiveEditAction, undoLiveEditAction, type LiveEditResult } from "./live-edit-actions";

const MAX_MESSAGE = 2000;

function Job({ job, projectId, undo, jobs, busy }: { job: LiveJob; projectId: string; undo: (id: string) => void; jobs: LiveJob[]; busy: boolean }) {
  const totals = changeTotals(job);
  const running = job.status === "running";
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border bg-bg2 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="min-w-0 break-words text-[13.5px] font-medium">{job.message}</span>
        <span className={`text-[12.5px] ${job.outcome === "committed" ? "text-good" : running ? "text-info" : "text-muted"}`}>
          {running ? "Working…" : (OUTCOME_LABEL[job.outcome ?? "failed"])}
          {totals && ` · ${totals}`}
        </span>
      </div>
      {job.events.map((e, i) =>
        e.type === "file" ? (
          <details key={i} open={running || job.events.length <= 6} className="text-[12.5px]">
            <summary className="cursor-pointer font-mono text-text2">
              {e.isNew ? "new" : "edited"} {e.path} <span className="text-good">+{e.added}</span> <span className="text-bad">−{e.removed}</span>
            </summary>
            <div className="mt-1.5">
              <DiffView diff={e.diff} />
            </div>
          </details>
        ) : e.type === "check" ? (
          <div key={i} className={`text-[12.5px] ${e.ok ? "text-good" : "text-warn"}`}>
            <span aria-hidden>{e.ok ? "✓ " : "◆ "}</span>
            {e.text}
            {e.issues?.length ? <ul className="m-0 mt-1 list-disc pl-5 text-text3">{e.issues.map((m) => <li key={m}>{m}</li>)}</ul> : null}
          </div>
        ) : e.type === "commit" ? (
          <div key={i} className="font-mono text-[12.5px] text-text3">{e.message}</div>
        ) : (
          <div key={i} className="text-[12.5px] text-muted">{e.text}</div>
        ),
      )}
      {job.summary && !running && <p className={`m-0 break-words text-[13px] ${job.outcome === "committed" ? "text-text2" : "text-text3"}`}>{job.summary}</p>}
      <div className="flex flex-wrap items-center gap-3">
        {canUndo(job, jobs) && (
          <Button variant="secondary" className="h-8 px-3 text-[13px]" disabled={busy} onClick={() => undo(job.id)}>
            Undo this change
          </Button>
        )}
        {job.outcome === "too_big" && (
          <Link href={`/projects/${projectId}/runs/new`} onClick={() => stashRunRequest(job.message)} className="text-[13px] text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent">
            Start a run from this request
          </Link>
        )}
      </div>
    </li>
  );
}

/**
 * Describe a change and the model makes it in the project's files while the live preview reloads. Each file it writes shows as a diff as it
 * happens; the standards check runs, and the change is committed on its own so it can be undone. A request that is too big becomes a run.
 */
export function LiveEditPanel({ projectId, modelId }: { projectId: string; modelId?: string }) {
  const [jobs, setJobs] = useState<LiveJob[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const field = useRef<HTMLTextAreaElement>(null);

  const apply = useCallback((r: LiveEditResult) => {
    if (r.error) setError(r.error);
    else {
      setError(undefined);
      if (r.jobs) setJobs(r.jobs);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const r = await liveEditsAction(projectId);
      if (alive && !r.error) setJobs(r.jobs ?? []);
    };
    void tick();
    const timer = setInterval(tick, pollMs(jobs));
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [projectId, jobs]);

  const running = jobs.some((j) => j.status === "running");
  const submit = () =>
    start(async () => {
      const r = await startLiveEditAction(projectId, text, modelId);
      apply(r);
      if (!r.error) setText("");
    });

  return (
    <section aria-label="Live edit" className="border-b border-border bg-panel px-5 py-3 md:px-8">
      <h2 className="m-0 text-[14px] font-semibold">Live edit</h2>
      <p className="m-0 mt-1 text-[12.5px] text-text3">Describe one change. It is made in your project&apos;s files, you see each diff as it is written, and it is committed so you can undo it. Big changes become a run.</p>
      <form
        className="mt-2 flex flex-wrap items-end gap-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!running && text.trim()) submit();
        }}
      >
        <label className="min-w-[260px] flex-1 text-[13px] text-text3">
          <span className="sr-only">Change to make</span>
          <textarea
            ref={field}
            value={text}
            maxLength={MAX_MESSAGE}
            rows={2}
            placeholder="For example: make the Vault title bigger and add a Back button on the Draft Arena screen"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !running && text.trim()) submit();
            }}
            className="w-full resize-y rounded-md border border-border bg-bg2 px-3 py-2 text-[13.5px] text-text focus-visible:outline-2 focus-visible:outline-accent"
          />
        </label>
        <Button type="submit" disabled={pending || running || !text.trim()}>
          {running ? "Working…" : "Apply live"}
        </Button>
      </form>
      {error && (
        <p role="alert" className="m-0 mt-2 break-words text-[13px] text-bad">
          {error}
        </p>
      )}
      {jobs.length > 0 && (
        <ul className="m-0 mt-3 flex max-h-[460px] list-none flex-col gap-2.5 overflow-auto p-0">
          {[...jobs].reverse().map((j) => (
            <Job key={j.id} job={j} jobs={jobs} projectId={projectId} busy={pending} undo={(id) => start(async () => apply(await undoLiveEditAction(projectId, id)))} />
          ))}
        </ul>
      )}
    </section>
  );
}
