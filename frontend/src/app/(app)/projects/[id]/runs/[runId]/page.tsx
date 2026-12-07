import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { RichText } from "@/components/ui/rich-text";
import { SectionLabel } from "@/components/ui/section-label";
import { StageList } from "@/components/ui/stage-list";
import { api } from "@/lib/api";
import type { RunDetail, RunPlan, RunResult } from "@/lib/api/types";
import { diffTotals, runStats, timeAgo } from "@/lib/format";
import { statusPresentation } from "@/lib/run-poll";
import { ApprovalFooter, CancelRunButton, CopyBranchButton } from "./run-actions";
import { RunProgress } from "./run-progress";

const PROPOSAL_NOTE = "Proposal only: no branch was pushed. The sandbox that applies changes comes with milestone 5.";
// Full literal class strings so Tailwind sees them; the icon and the word carry the status, the color only backs them up.
const toneText = { good: "text-good", warn: "text-warn", info: "text-info", bad: "text-bad", muted: "text-muted" };


function SidePanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-[10px] border border-border bg-panel p-4">
      <SectionLabel>{title}</SectionLabel>
      {children}
    </section>
  );
}

const list = "m-0 flex list-none flex-col gap-[7px] p-0 text-[13px] text-text3";

function Header({ run, projectId }: { run: RunDetail; projectId: string }) {
  const status = statusPresentation(run.status, run.stage);
  const meta = "flex flex-wrap gap-3.5 mt-2 text-[13px] text-muted";
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="m-0 text-2xl font-semibold">{run.request}</h1>
        <div className={meta}>
          <span className={`inline-flex items-center gap-1.5 ${toneText[status.tone]}`}>
            <span aria-hidden>{status.icon}</span>
            {status.label}
          </span>
          {run.result ? (
            <>
              <span>Persona · {run.personaName}</span>
              <span>{runStats(run.result.minutes, run.stages.length, run.result.sendBacks)}</span>
            </>
          ) : (
            <>
              <span className="font-mono">{run.branch}</span>
              <span>Persona · {run.personaName}</span>
              <span>
                Started {timeAgo(run.startedAt)} by {run.startedBy}
              </span>
            </>
          )}
        </div>
      </div>
      {run.result ? (
        <div className="flex gap-2.5">
          {run.branchPushed !== false && <CopyBranchButton branch={run.branch} />}
          {run.branchPushed !== false && (
            <a href={`https://${run.repoUrl}/tree/${run.branch}`} target="_blank" rel="noopener noreferrer" className={buttonClasses("primary")}>
              Open on GitHub
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          )}
        </div>
      ) : (
        (run.status === "waiting" || run.status === "running") && <CancelRunButton projectId={projectId} runId={run.id} />
      )}
    </header>
  );
}

/** A run from the real backend has no plan until the Architect agent exists, but it still waits at the gate: keep it actionable. */
function NoPlanGate({ run, projectId }: { run: RunDetail; projectId: string }) {
  // shortcut: no plan is generated yet (Architect agent, M5), approving just moves the run on; remove this when every run has a plan
  return (
    <section aria-label="Approval gate" className="flex min-w-0 flex-[999_1_460px] flex-col rounded-lg border border-border bg-panel">
      <div className="border-b border-border px-5 py-3.5 font-semibold">Waiting for your approval</div>
      <p className="m-0 px-5 py-4 text-[13px] leading-normal text-text3">
        No plan has been written for this run yet. You can approve it to move on to Dev, send it back with a reason, or cancel the run.
      </p>
      <ApprovalFooter projectId={projectId} runId={run.id} />
    </section>
  );
}

function PlanPanel({ plan, run, projectId }: { plan: RunPlan; run: RunDetail; projectId: string }) {
  return (
    <section aria-label="Architect plan" className="flex min-w-0 flex-[999_1_460px] flex-col rounded-lg border border-border bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="font-semibold">Plan</span>
          <span className="text-[12.5px] text-muted">
            Architect · {plan.model} · {plan.tokens}
          </span>
        </div>
        <Badge tone="good">Persona check · {plan.personaCheck}</Badge>
      </div>
      <div className="flex flex-col gap-4 p-5 leading-[1.6] text-text2">
        <div>
          <h2 className="m-0 mb-1.5 text-[15px] font-semibold text-text">Approach</h2>
          <p className="m-0">
            <RichText text={plan.approach} codeClass="text-accenttext" />
          </p>
        </div>
        <div>
          <h2 className="m-0 mb-1.5 text-[15px] font-semibold text-text">Changes</h2>
          <ul className="m-0 list-disc pl-[18px]">
            {plan.changes.map((c) => (
              <li key={c}>
                <RichText text={c} />
              </li>
            ))}
          </ul>
        </div>
        {plan.decision && (
          <div className="rounded-[9px] border border-border bg-bg2 px-3.5 py-3">
            <div className="mb-1 text-[13px] font-semibold">{plan.decision.title}</div>
            <div className="text-[13px] text-muted">{plan.decision.text}</div>
          </div>
        )}
      </div>
      {run.status === "waiting" && <ApprovalFooter projectId={projectId} runId={run.id} />}
    </section>
  );
}

function ContextAside({ plan }: { plan: RunPlan }) {
  return (
    <aside aria-label="Agent context" className="flex flex-[1_1_260px] flex-col gap-3.5 md:max-w-[300px]">
      <SidePanel title="Prompt layers">
        <ol className={`${list} text-text`}>
          {plan.promptLayers.map((l) => (
            <li key={l.label} className="flex justify-between gap-3">
              <span>{l.label}</span>
              <span className={l.kind === "generated" ? "text-accent" : "text-muted"}>{l.kind}</span>
            </li>
          ))}
        </ol>
      </SidePanel>
      <SidePanel title={`Tool calls · ${plan.toolCallTotal}`}>
        <ul className={`${list} font-mono text-xs`}>
          {plan.toolCalls.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </SidePanel>
    </aside>
  );
}

/** What the run is doing while no plan exists yet: the Architect is writing it, or a later stage is working. */
function WorkingPanel({ run }: { run: RunDetail }) {
  const architect = /architect/i.test(run.stage);
  return (
    <section aria-label="Run progress" role="status" className="flex min-w-0 flex-[999_1_460px] flex-col gap-2 rounded-lg border border-border bg-panel px-5 py-6">
      <div className="flex items-center gap-2.5 font-semibold">
        <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-info border-t-transparent motion-reduce:animate-none" />
        {architect ? "The architect is writing the plan" : `${run.stage} is working`}
      </div>
      <p className="m-0 text-[13px] leading-normal text-text3">
        {architect ? "It reads your request and the project's code and decisions, then proposes a plan for you to approve." : "This page updates by itself when the stage changes."}
        {" "}You can leave this page: the run keeps going.
      </p>
    </section>
  );
}

/** A run that ended without finishing: say so loudly, with the reason when there is one, and a way back. */
function EndedNotice({ run, projectId }: { run: RunDetail; projectId: string }) {
  const failed = run.status === "failed";
  const p = statusPresentation(run.status, run.stage);
  return (
    <div role={failed ? "alert" : "status"} className={`flex flex-col gap-2 rounded-lg border bg-panel px-5 py-4 ${failed ? "border-bad" : "border-border"}`}>
      <div className={`flex items-center gap-2 font-semibold ${toneText[p.tone]}`}>
        <span aria-hidden>{p.icon}</span>
        {failed ? "This run failed" : "This run was cancelled"}
      </div>
      {run.notice && <p className="m-0 text-[13.5px] leading-normal text-text2">{run.notice}</p>}
      <Link href={`/projects/${projectId}`} className="w-fit text-[13px] text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent">
        Back to {run.projectName}
      </Link>
    </div>
  );
}

function Delta({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="whitespace-nowrap">
      {added > 0 && <span className="text-good">+{added}</span>} {removed > 0 && <span className="text-bad">−{removed}</span>}
    </span>
  );
}

function Result({ run, result }: { run: RunDetail; result: RunResult }) {
  const totals = diffTotals(result.files);
  return (
    <div className="flex flex-wrap items-start gap-5">
      <section aria-labelledby="branch" className="min-w-0 flex-[999_1_480px] overflow-hidden rounded-lg border border-border bg-panel">
        <div className="flex flex-wrap justify-between gap-2.5 border-b border-border px-5 py-3.5">
          <h2 id="branch" className="m-0 break-all font-mono text-[15px] font-semibold">
            {run.branch}
          </h2>
          <span className="text-[13px] text-muted">
            {result.files.length} files · <Delta {...totals} />
          </span>
        </div>
        {run.branchPushed === false && <p className="m-0 border-b border-divider px-5 py-2.5 text-[13px] text-text3">{PROPOSAL_NOTE}</p>}
        <ul className={`m-0 list-none p-0 font-mono text-[12.5px]`}>
          {result.files.map((f) => (
            <li key={f.path} className="flex justify-between gap-3 border-b border-divider px-5 py-2.5 last:border-b-0">
              <span className="min-w-0 break-all">{f.path}</span>
              <Delta added={f.added} removed={f.removed} />
            </li>
          ))}
        </ul>
      </section>
      <aside aria-label="Run summary" className="flex flex-[1_1_320px] flex-col gap-3.5">
        <SidePanel title={/desk check/i.test(result.qa.headline) ? "QA · desk check" : "QA"}>
          <div className="font-semibold text-good">{result.qa.headline}</div>
          <p className="m-0 mt-1.5 text-[13px] leading-normal text-text3">{result.qa.detail}</p>
        </SidePanel>
        <SidePanel title="Review">
          <div className="font-semibold">{result.review.headline}</div>
          <ul className="m-0 mt-2 list-disc pl-[18px] text-[13px] leading-[1.6] text-text3">
            {result.review.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </SidePanel>
        <SidePanel title="Saved to the knowledge graph">
          <ul className={list}>
            {result.graph.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </SidePanel>
      </aside>
    </div>
  );
}

async function Run({ params }: { params: Promise<{ id: string; runId: string }> }) {
  await connection(); // run data and "started ... ago" depend on the clock
  const { id, runId } = await params;
  const run = await api.getRun(runId);
  if (!run || run.projectId !== id) notFound(); // a run only opens under its own project

  return (
    <div className="flex flex-col gap-5">
      <nav aria-label="Breadcrumb" className="text-[13px] text-muted">
        <Link href="/projects">Projects</Link> / {run.projectName} / <span aria-current="page">Run {run.id.replace(/^run-/, "")}</span>
      </nav>
      <Header run={run} projectId={id} />
      <RunProgress status={run.status} />
      {(run.status === "failed" || run.status === "cancelled") && <EndedNotice run={run} projectId={id} />}
      {run.notice && run.status !== "failed" && run.status !== "cancelled" && (
        <p role="status" className="m-0 rounded-md border border-border bg-panel px-3.5 py-2.5 text-[13px] text-text3">
          {run.notice}
        </p>
      )}
      {run.result ? (
        <>
          <StageList stages={run.stages} orientation="horizontal" />
          <Result run={run} result={run.result} />
        </>
      ) : (
        <div className="flex flex-wrap items-start gap-5">
          <div className="flex-[1_1_220px] md:max-w-[240px]">
            <StageList stages={run.stages} />
          </div>
          {run.plan ? (
            <>
              <PlanPanel plan={run.plan} run={run} projectId={id} />
              <ContextAside plan={run.plan} />
            </>
          ) : (
            (run.status === "waiting" ? <NoPlanGate run={run} projectId={id} /> : run.status === "running" && <WorkingPanel run={run} />)
          )}
        </div>
      )}
    </div>
  );
}

// Stage progress comes from <RunProgress> polling (its shortcut note says when to move to SSE).
export default function RunPage({ params }: PageProps<"/projects/[id]/runs/[runId]">) {
  return (
    <Suspense fallback={<div aria-hidden className="h-96 animate-pulse rounded-lg border border-border bg-panel" />}>
      <Run params={params} />
    </Suspense>
  );
}
