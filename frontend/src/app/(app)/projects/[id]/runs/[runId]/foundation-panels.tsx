import { Badge } from "@/components/ui/badge";
import { DesignScreens } from "@/components/ui/design-screens";
import { Markdown } from "@/components/ui/markdown";
import { withoutScoreTables } from "@/lib/foundation";
import { Table } from "@/components/ui/table";
import type { AuthGate, FoundationDraft, FoundationState } from "@/lib/api/types";
import { CONFIDENCE_TARGET, confidenceView, formatAverage, liftAdvice, scoreWord } from "@/lib/foundation";
import { AnswersForm, ApprovalFooter } from "./run-actions";

const panel = "flex min-w-0 flex-[999_1_460px] flex-col rounded-lg border border-border bg-panel";
const h3 = "m-0 text-[15px] font-semibold text-text";

/** The founder's gate before a foundation step: the agent's questions, one answer box each. */
export function AnswersPanel({ foundation, projectId, runId }: { foundation: FoundationState; projectId: string; runId: string }) {
  return (
    <section aria-labelledby="answers-title" className={panel}>
      <div className="flex flex-col gap-1.5 px-5 py-3.5">
        <h2 id="answers-title" className="m-0 font-semibold">
          Questions before we continue
        </h2>
        {foundation.reason && <p className="m-0 text-[13px] leading-normal text-text3">{foundation.reason}</p>}
        <Understanding foundation={foundation} />
        <p className="m-0 text-[13px] leading-normal text-muted">Answer what you can. A question you leave empty is recorded as &quot;I don&apos;t know&quot;.</p>
      </div>
      <AnswersForm projectId={projectId} runId={runId} questions={foundation.questions ?? []} />
    </section>
  );
}

/** How sure the interview is: a number, a word and a bar (never the bar alone), the round, and what Forger has understood so far. */
function Understanding({ foundation }: { foundation: FoundationState }) {
  const c = confidenceView(foundation.confidence);
  return (
    <div className="flex flex-col gap-2 rounded-[9px] border border-border bg-bg2 px-3.5 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
        <span className="font-semibold text-text">Round {foundation.rounds}</span>
        {c && (
          <span className="text-text2">
            Forger understands about <strong className="text-text">{c.percent}%</strong> of what it needs · {c.word}
          </span>
        )}
      </div>
      {c && (
        <div role="progressbar" aria-label="How much of what it needs Forger understands" aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.percent} aria-valuetext={`${c.percent}%, ${c.word}`} className="relative h-2 overflow-hidden rounded-full bg-border">
          <div className={`h-full rounded-full ${c.percent >= CONFIDENCE_TARGET ? "bg-good" : "bg-info"}`} style={{ width: `${c.percent}%` }} />
          <span aria-hidden className="absolute inset-y-0 w-px bg-text3" style={{ left: `${CONFIDENCE_TARGET}%` }} />
        </div>
      )}
      {c && <span className="text-xs text-muted">The interview asks again until it is {CONFIDENCE_TARGET}% sure, or until you continue.</span>}
      {foundation.understood && <p className="m-0 text-[13px] leading-normal text-text2">{foundation.understood}</p>}
    </div>
  );
}

function Verdict({ ok, pass, fail }: { ok: boolean; pass: string; fail: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 font-semibold ${ok ? "text-good" : "text-bad"}`}>
      <span aria-hidden>{ok ? "✓" : "✕"}</span>
      {ok ? pass : fail}
    </span>
  );
}

/** The authenticity score: rules, average, weakest dimensions and all 16 dimensions. Shown next to the document, never instead of it. */
function AuthenticityCheck({ gate }: { gate: AuthGate }) {
  return (
    <section aria-labelledby="auth-title" className="flex flex-col gap-3 rounded-[9px] border border-border bg-bg2 p-4">
      <h3 id="auth-title" className={h3}>
        Authenticity check
      </h3>
      <p className="m-0 text-[13px] text-muted">Each dimension scores 0 generic, 1 assumed or 2 evidenced.</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Verdict ok={gate.passed} pass="Passes" fail="Does not pass yet" />
        <span className="text-[13px] text-text2">Average {formatAverage(gate.average)}</span>
      </div>
      {!gate.passed && (
        <p role="note" className="m-0 text-[13px] leading-normal text-text2">
          This document does not pass the check yet: {liftAdvice(gate)}. You may still approve it: your approval is the signature.
        </p>
      )}
      <ul aria-label="Pass rules" className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px]">
        {gate.rules.map((r) => (
          <li key={r.n} className="flex flex-wrap items-baseline gap-x-2.5">
            <Verdict ok={r.ok} pass="Pass" fail="Fail" />
            <span className="text-text2">
              Rule {r.n}: {r.text}
            </span>
          </li>
        ))}
      </ul>
      {gate.failing.length > 0 && (
        <div className="text-[13px] text-text2">
          <span className="font-semibold text-text">Weakest dimensions: </span>
          {gate.failing.map((d) => `${d.name} (${d.score})`).join(", ")}
        </div>
      )}
      <div className="rounded-md border border-border bg-panel">
        <Table>
          <caption className="sr-only">All {gate.dimensions.length} authenticity dimensions</caption>
          <thead>
            <tr>
              <th scope="col">Lens</th>
              <th scope="col">Dimension</th>
              <th scope="col">Score</th>
              <th scope="col">Summary</th>
            </tr>
          </thead>
          <tbody>
            {gate.dimensions.map((d) => (
              <tr key={d.id} className="align-top">
                <td className="text-muted">{d.lens}</td>
                <td className="font-medium">{d.name}</td>
                <td className="whitespace-nowrap">
                  {d.score} · {scoreWord(d.score)}
                </td>
                <td className="text-text3">{d.summary}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </section>
  );
}

/** A drafted foundation document waiting for the founder: read it, approve it, or send it back with a reason. */
export function ReviewPanel({ draft, projectId, runId }: { draft: FoundationDraft; projectId: string; runId: string }) {
  return (
    <section aria-labelledby="review-title" className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border px-5 py-3.5">
        <h2 id="review-title" className="m-0 font-semibold">
          {draft.title}
        </h2>
        <Badge tone="warn">Draft · waiting for your review</Badge>
      </div>
      <div className="flex flex-col gap-5 p-5">
        {draft.gate && <AuthenticityCheck gate={draft.gate} />}
        {draft.kind === "design" && draft.screensFailed && (
          <p role="note" className="m-0 rounded-[9px] border border-warn bg-warn/3 px-3.5 py-3 text-[13px] leading-normal text-text2">
            <span aria-hidden className="text-warn">◆ </span>
            The screens could not be drawn this time. Send the draft back to try again.
          </p>
        )}
        {draft.kind === "design" && draft.skills && draft.skills.length > 0 && (
          <p className="m-0 text-[12.5px] text-muted">
            Guided by the design skills: <span className="font-mono text-text3">{draft.skills.join(", ")}</span>. Switch them on or off in Settings, Skills.
          </p>
        )}
        {draft.screens && draft.screens.length > 0 && <DesignScreens screens={draft.screens} />}
        {draft.screens && draft.screens.length > 0 ? (
          <details className="group rounded-[9px] border border-border">
            <summary className="cursor-pointer px-3.5 py-2.5 text-[13px] font-medium text-text2 focus-visible:outline-2 focus-visible:outline-accent">Design document</summary>
            <div className="border-t border-border p-4">
              <Markdown text={draft.content} headingStart={4} />
            </div>
          </details>
        ) : (
          <Markdown text={draft.gate ? withoutScoreTables(draft.content) : draft.content} headingStart={3} />
        )}
      </div>
      <ApprovalFooter projectId={projectId} runId={runId} subject="document" />
    </section>
  );
}
