import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { DesignScreens } from "@/components/ui/design-screens";
import { Markdown } from "@/components/ui/markdown";
import { RichText } from "@/components/ui/rich-text";
import { SectionLabel } from "@/components/ui/section-label";
import { StageList } from "@/components/ui/stage-list";
import { api } from "@/lib/api";
import type { RunDetail, RunPlan, RunResult, RunStage } from "@/lib/api/types";
import { personaLabel } from "@/lib/persona-input";
import { diffTotals, formatTokenCount, runStats, timeAgo } from "@/lib/format";
import { foundationNote, foundationView, foundationWorking } from "@/lib/foundation";
import { statusPresentation } from "@/lib/run-poll";
import { exitPresentation, type QaCommand, patchUrl, qaTone, runOutcome, workingCopy, canResume, mergeCommand } from "@/lib/run-view";
import { ApprovalFooter, CancelRunButton, CopyBranchButton, CopyCommandButton, ResumeRunButton } from "./run-actions";
import { AnswersPanel, ReviewPanel } from "./foundation-panels";
import { RunProgress } from "./run-progress";
import { StageModelPicker } from "./stage-model-picker";
import { canChangeModel, neighbours, pickStage, stageDoc, stageKey } from "@/lib/stage-nav";
import { UsageByAgent } from "@/components/ui/usage-table";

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
  const status = statusPresentation(run.status, run.stage, run.foundation?.gate);
  const meta = "flex flex-wrap gap-3.5 mt-2 text-[13px] text-muted";
  const outcome = run.result ? runOutcome(run, run.result) : null;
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
              <span>Persona · {personaLabel({ name: run.personaName })}</span>
              <span>{runStats(run.result.minutes, run.stages.length, run.result.sendBacks)}</span>
            </>
          ) : (
            <>
              <span className="font-mono">{run.branch}</span>
              <span>Persona · {personaLabel({ name: run.personaName })}</span>
              <span>
                Started {timeAgo(run.startedAt)} by {run.startedBy}
              </span>
            </>
          )}
        </div>
      </div>
      {run.result ? (
        <div className="flex flex-wrap gap-2.5">
          {outcome?.kind === "legacy" && <CopyBranchButton branch={run.branch} />}
          {outcome?.kind === "pushed" && <CopyBranchButton branch={run.branch} />}
          {(outcome?.kind === "legacy" || outcome?.kind === "pushed") && (
            <a
              href={outcome.kind === "pushed" ? outcome.url : `https://${run.repoUrl}/tree/${run.branch}`}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClasses("primary")}
            >
              Open on GitHub
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          )}
          {run.result.patchAvailable && (
            <a href={patchUrl(process.env.NEXT_PUBLIC_API_URL, run.id)} download={`${run.id}.patch`} className={buttonClasses("secondary")}>
              Download patch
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

/** What the run is doing while no plan exists yet (the Architect is writing it) or while a later stage works. */
function WorkingPanel({ run }: { run: RunDetail }) {
  const meta = run.stages.find((s) => s.state === "current")?.meta;
  const copy = workingCopy(run.stage, meta);
  const title = foundationWorking(run.stage, meta) ?? copy.title;
  const body = copy.body;
  return (
    <section aria-label="Run progress" role="status" className="flex min-w-0 flex-[999_1_460px] flex-col gap-2 rounded-lg border border-border bg-panel px-5 py-6">
      <div className="flex items-center gap-2.5 font-semibold">
        <span aria-hidden className="size-4 shrink-0 animate-spin rounded-full border-2 border-info border-t-transparent motion-reduce:animate-none" />
        {title}
      </div>
      <p className="m-0 text-[13px] leading-normal text-text3">
        {body} You can leave this page: the run keeps going.
      </p>
      {run.notice && <p className="m-0 break-words text-[13px] leading-normal text-text2">{run.notice}</p>}
      <LiveActivity activity={run.activity} />
    </section>
  );
}

/** Dev's file writes and commands as they happen (the page refreshes every few seconds), newest first. */
function LiveActivity({ activity }: { activity: RunDetail["activity"] }) {
  if (!activity?.length) return null;
  const files = new Set(activity.filter((a) => a.path).map((a) => a.path)).size;
  return (
    <div className="mt-1 border-t border-divider pt-2.5">
      <div className="text-xs text-muted">
        Live · {files} {files === 1 ? "file" : "files"} written so far
      </div>
      <ul aria-label="What Dev is doing" className="m-0 mt-1.5 flex list-none flex-col gap-1 p-0 font-mono text-[12.5px] text-text3">
        {activity.slice(-8).reverse().map((a) => (
          <li key={a.at + a.text} className="flex justify-between gap-3">
            <span className="min-w-0 break-all">{a.text}</span>
            <span className="shrink-0 text-muted">{new Date(a.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
          </li>
        ))}
      </ul>
    </div>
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
        {failed ? `This run failed at ${run.stage}` : "This run was cancelled"}
      </div>
      {run.notice && <p className="m-0 break-words text-[13.5px] leading-normal text-text2">{run.notice}</p>}
      {canResume(run.status) && <ResumeRunButton projectId={projectId} runId={run.id} />}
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

const COMMANDS_SHOWN = 4;

function CommandRow({ c }: { c: QaCommand }) {
  const e = exitPresentation(c);
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-divider py-2 first:border-t-0">
      <code className="min-w-0 flex-[1_1_160px] break-all font-mono text-xs text-text2">{c.command}</code>
      <span className={`inline-flex items-center gap-1 whitespace-nowrap text-xs ${e.ok ? "text-good" : "text-bad"}`}>
        <span aria-hidden>{e.icon}</span>
        {e.label}
      </span>
    </li>
  );
}

/** The commands QA really ran, with exit codes as words. Collapsed after the first few. */
function QaCommands({ commands }: { commands?: QaCommand[] }) {
  if (!commands?.length) return <p className="m-0 mt-2.5 text-[13px] text-text3">No commands were recorded.</p>;
  const head = commands.slice(0, COMMANDS_SHOWN);
  const rest = commands.slice(COMMANDS_SHOWN);
  return (
    <div className="mt-2.5">
      <div className="text-xs text-muted">Commands run · {commands.length}</div>
      <ul className="m-0 mt-1 list-none p-0">
        {head.map((c, i) => (
          <CommandRow key={i} c={c} />
        ))}
      </ul>
      {rest.length > 0 && (
        <details className="group">
          <summary className="w-fit cursor-pointer text-[13px] text-accent focus-visible:outline-2 focus-visible:outline-accent">Show {rest.length} more</summary>
          <ul className="m-0 mt-1 list-none p-0">
            {rest.map((c, i) => (
              <CommandRow key={i} c={c} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Result({ run, result, projectId }: { run: RunDetail; result: RunResult; projectId: string }) {
  const totals = diffTotals(result.files);
  const outcome = runOutcome(run, result);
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
        {outcome.kind === "proposal" && <p className="m-0 border-b border-divider px-5 py-2.5 text-[13px] text-text3">{PROPOSAL_NOTE}</p>}
        {outcome.kind === "pushed" && (
          <p className="m-0 border-b border-divider px-5 py-2.5 text-[13px] text-text3">
            <span aria-hidden className="text-good">✓ </span>
            Pushed to GitHub as <span className="break-all font-mono">{run.branch}</span>.
          </p>
        )}
        {outcome.kind === "local" && (
          <div role="note" className="flex flex-col gap-2 border-b border-divider px-5 py-3 text-[13px] leading-normal text-text2">
            <span className="font-semibold text-text">
              <span aria-hidden className="text-good">✓ </span>{outcome.applied ? "The files are in your local folder" : "Branch created in your local folder"}
            </span>
            <span>
              Branch <span className="break-all font-mono">{outcome.branch ?? run.branch}</span>
              {outcome.path && (
                <>
                  {" "}in <span className="break-all font-mono">{outcome.path}</span>
                </>
              )}
              . Nothing was pushed.{outcome.applied ? " The change is committed there and the folder is on it." : " Your folder was not changed."}
            </span>
            {outcome.applied && (
              <Link href={`/projects/${projectId}/chat`} className="w-fit text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent">
                See it running in the chat (Live preview)
              </Link>
            )}
            {!outcome.applied && outcome.path && (
              <div className="flex flex-wrap items-center gap-2.5">
                <code className="min-w-0 break-all rounded-md border border-border bg-bg2 px-2.5 py-1.5 font-mono text-xs">{mergeCommand(outcome.path, outcome.branch ?? run.branch)}</code>
                <CopyCommandButton command={mergeCommand(outcome.path, outcome.branch ?? run.branch)} />
              </div>
            )}
          </div>
        )}
        {outcome.kind === "pushed-unsafe" && (
          <p className="m-0 break-all border-b border-divider px-5 py-2.5 text-[13px] text-text3">
            <span aria-hidden className="text-warn">◆ </span>
            The backend reported a branch address that is not a GitHub link, so it is shown as text: <span className="font-mono">{outcome.text}</span>
          </p>
        )}
        {outcome.kind === "not-pushed" && (
          <div role="note" className="flex flex-col gap-1 border-b border-divider bg-warn/3 px-5 py-3 text-[13px] leading-normal text-text2">
            <span className="font-semibold text-warn">
              <span aria-hidden>◆ </span>Nothing was pushed
            </span>
            {outcome.reason && <span className="break-words">{outcome.reason}</span>}
            {result.patchAvailable && <span className="text-text3">The change is available as a patch.</span>}
            <Link href={`/projects/${projectId}/settings`} className="w-fit text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent">
              Set a repository token in project settings
            </Link>
          </div>
        )}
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
          <div className={`font-semibold ${toneText[qaTone(run, result.qa)]}`}>{result.qa.headline}</div>
          <p className="m-0 mt-1.5 whitespace-pre-line break-words text-[13px] leading-normal text-text3">{result.qa.detail}</p>
          {run.mode === "sandbox" && <QaCommands commands={result.qa.commands} />}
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

/**
 * One stage on its own: go to the stage before or after it, give it another model, and read what it produced.
 * A stage that is finished shows its approved document; the stage the run is at keeps its normal view below this panel.
 */
async function StagePanel({ run, projectId, stage, options }: { run: RunDetail; projectId: string; stage: RunStage; options: { id: string; label: string }[] }) {
  const { prev, next } = neighbours(run.stages, stage.label);
  const key = stageKey(stage.label);
  const kind = stageDoc(key);
  const doc = stage.state === "done" && kind ? await api.listDocuments(projectId).then((l) => l.find((d) => d.kind === kind)).then((d) => (d ? api.getDocument(projectId, d.id) : null)).catch(() => null) : null;
  const href = (label: string) => `/projects/${projectId}/runs/${run.id}?stage=${encodeURIComponent(label)}`;
  const link = "text-[13px] text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent";
  return (
    <section aria-label={`${stage.label} stage`} className="flex min-w-0 flex-[999_1_460px] flex-col gap-4 rounded-lg border border-border bg-panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h2 className="m-0 text-[15px] font-semibold">
          {stage.label} <span className="font-normal text-muted">· {stage.meta === "failed" ? "failed" : stage.state === "done" ? "done" : stage.state === "pending" ? "not started" : stage.state === "gate" ? "waiting for approval" : "in progress"}</span>
        </h2>
        <nav aria-label="Stage navigation" className="flex gap-4">
          {prev ? <Link href={href(prev.label)} className={link}>← {prev.label}</Link> : <span className="text-[13px] text-faint">← Back</span>}
          {next ? <Link href={href(next.label)} className={link}>{next.label} →</Link> : <span className="text-[13px] text-faint">Next →</span>}
        </nav>
      </div>
      {key && run.stageModels?.[key] && <StageModelPicker projectId={projectId} runId={run.id} stage={key} current={run.stageModels[key]} options={options} disabled={!canChangeModel(run.status)} />}
      {stage.state === "done" && kind && !doc && <p className="m-0 text-[13px] text-text3">The approved document is in Foundation.</p>}
      {doc?.screens && doc.screens.length > 0 && <DesignScreens screens={doc.screens} />}
      {doc?.content && (
        <details open className="rounded-md border border-border bg-bg2 px-4 py-3">
          <summary className="cursor-pointer text-[13px] font-semibold">{doc.title} · version {doc.version}</summary>
          <div className="mt-3 leading-[1.6] text-text2">
            <Markdown text={doc.content} headingStart={4} />
          </div>
        </details>
      )}
      {stage.state === "pending" && <p className="m-0 text-[13px] text-text3">This stage has not started. Pick its model now and it is used when it starts.</p>}
      <Link href={`/projects/${projectId}/runs/${run.id}`} className={link}>
        Back to where the run is now
      </Link>
    </section>
  );
}

async function Run({ params, searchParams }: { params: Promise<{ id: string; runId: string }>; searchParams: Promise<{ stage?: string }> }) {
  await connection(); // run data and "started ... ago" depend on the clock
  const { id, runId } = await params;
  const { stage: wantedStage } = await searchParams;
  const [run, usage, setup] = await Promise.all([api.getRun(runId), api.getRunUsage(runId).catch(() => null), api.getRunSetup(id).catch(() => null)]);
  if (!run || run.projectId !== id) notFound(); // a run only opens under its own project

  // A sandbox run keeps its plan while Dev, QA and Review work: show the phase next to it.
  const sandboxWorking = run.mode === "sandbox" && run.status === "running" && !!run.plan && !/architect|approval/i.test(run.stage);
  // The notice already sits inside the working panel or the not-pushed note in these cases.
  const noticeShownBelow = (run.status === "running" && (!run.plan || sandboxWorking)) || (!!run.result && ["not-pushed", "local"].includes(runOutcome(run, run.result).kind));
  const view = foundationView(run);
  const picked = pickStage(run.stages, wantedStage);
  const atPicked = !picked || picked.state === "current" || picked.state === "gate"; // the stage the run is at keeps its normal view
  const options = setup?.roles[0]?.models ?? [];
  const stageHref = (label: string) => `/projects/${id}/runs/${run.id}?stage=${encodeURIComponent(label)}`;
  const note = foundationNote(run.foundation);
  // what the run is doing at the stage it is at (the plan, the questions, the document to approve, or the progress)
  const body = (
    <>
        {view.kind === "answers" && run.foundation ? (
            <AnswersPanel foundation={run.foundation} projectId={id} runId={run.id} />
          ) : view.kind === "review" && run.foundation?.draft ? (
            <ReviewPanel draft={run.foundation.draft} projectId={id} runId={run.id} />
          ) : view.kind === "empty" ? (
            <p role="status" className="m-0 min-w-0 flex-[999_1_460px] rounded-lg border border-border bg-panel px-5 py-4 text-[13px] text-text3">
              This step has nothing to show yet; refresh.
            </p>
          ) : view.kind === "working" ? (
            <WorkingPanel run={run} />
          ) : run.plan ? (
            <>
              {sandboxWorking ? (
                <div className="grid min-w-0 flex-[999_1_460px] content-start gap-5">
                  <WorkingPanel run={run} />
                  <PlanPanel plan={run.plan} run={run} projectId={id} />
                </div>
              ) : (
                <PlanPanel plan={run.plan} run={run} projectId={id} />
              )}
              <ContextAside plan={run.plan} />
            </>
          ) : (
            (run.status === "waiting" ? <NoPlanGate run={run} projectId={id} /> : run.status === "running" && <WorkingPanel run={run} />)
          )}
    </>
  );
  return (
    <div className="flex flex-col gap-5">
      <nav aria-label="Breadcrumb" className="text-[13px] text-muted">
        <Link href="/projects">Projects</Link> / {run.projectName} / <span aria-current="page">Run {run.id.replace(/^run-/, "")}</span>
      </nav>
      <Header run={run} projectId={id} />
      <RunProgress status={run.status} />
      {note && <p className="m-0 text-[13px] text-muted">{note}</p>}
      {(run.status === "failed" || run.status === "cancelled") && <EndedNotice run={run} projectId={id} />}
      {run.notice && run.status !== "failed" && run.status !== "cancelled" && !noticeShownBelow && (
        <p role="status" className="m-0 rounded-md border border-border bg-panel px-3.5 py-2.5 text-[13px] text-text3">
          {run.notice}
        </p>
      )}
      {usage && usage.total.calls > 0 && (
        // one quiet line; the per-agent table opens on demand, so it does not push the stages and the plan down
        <details className="group -mt-2 text-[13px] text-muted">
          <summary className="cursor-pointer list-none rounded-md py-1 hover:text-text focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
            <span aria-hidden className="mr-1.5 inline-block transition-transform group-open:rotate-90">▸</span>
            Tokens · {formatTokenCount(usage.total.totalTokens)} ({formatTokenCount(usage.total.inputTokens)} in, {formatTokenCount(usage.total.outputTokens)} out) · {usage.total.calls} {usage.total.calls === 1 ? "call" : "calls"}
          </summary>
          <div className="mt-2 rounded-[10px] border border-border bg-panel p-4">
            <UsageByAgent rows={usage.bySource} />
          </div>
        </details>
      )}
      {run.result ? (
        <>
          <StageList stages={run.stages} orientation="horizontal" hrefFor={stageHref} selected={picked?.label} />
          {picked && <StagePanel run={run} projectId={id} stage={picked} options={options} />}
          <Result run={run} result={run.result} projectId={id} />
        </>
      ) : (
        <div className="flex flex-wrap items-start gap-5">
          <div className="flex-[1_1_220px] md:max-w-[240px]">
            <StageList stages={run.stages} hrefFor={stageHref} selected={picked?.label} />
          </div>
          {picked && (
            <div className="grid min-w-0 flex-[999_1_460px] content-start gap-5">
              <StagePanel run={run} projectId={id} stage={picked} options={options} />
              {atPicked && body}
            </div>
          )}
          {!picked && body}
        </div>
      )}
    </div>
  );
}

// Stage progress comes from <RunProgress> polling (its shortcut note says when to move to SSE).
export default function RunPage({ params, searchParams }: PageProps<"/projects/[id]/runs/[runId]">) {
  return (
    <Suspense fallback={<div aria-hidden className="h-96 animate-pulse rounded-lg border border-border bg-panel" />}>
      <Run params={params} searchParams={searchParams} />
    </Suspense>
  );
}
