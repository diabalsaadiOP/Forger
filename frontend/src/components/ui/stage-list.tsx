import Link from "next/link";
import type { ReactNode } from "react";
import type { Tone } from "./badge";

export type Stage = {
  label: string;
  state: "done" | "current" | "gate" | "pending";
  meta?: string;
  note?: { text: string; tone: Tone | "muted" };
};

const noteColor = { good: "text-good", warn: "text-warn", info: "text-info", bad: "text-bad", muted: "text-muted" };

function Marker({ state }: { state: Stage["state"] }) {
  if (state === "done")
    return (
      <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-good text-xs font-bold text-onaccent">
        ✓
      </span>
    );
  if (state === "gate") return <span aria-hidden className="size-5 shrink-0 rotate-45 rounded-[4px] border-2 border-warn" />;
  if (state === "current") return <span aria-hidden className="size-5 shrink-0 rounded-full border-[5px] border-info" />;
  return <span aria-hidden className="size-5 shrink-0 rounded-full border-[1.5px] border-faint" />;
}

// State is also spoken, so it never relies on the marker's color alone.
const stateWord = { done: "Done", current: "In progress", gate: "Waiting for approval", pending: "Pending" };

/** A stage name that opens that stage's page when the list is navigable. */
function Name({ label, hrefFor, selected }: { label: string; hrefFor?: (label: string) => string | undefined; selected?: string }): ReactNode {
  const href = hrefFor?.(label);
  if (!href) return label;
  return (
    <Link href={href} aria-current={selected === label ? "true" : undefined} className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent aria-[current=true]:underline">
      {label}
    </Link>
  );
}

export function StageList({ stages, orientation = "vertical", hrefFor, selected }: { stages: Stage[]; orientation?: "vertical" | "horizontal"; hrefFor?: (label: string) => string | undefined; selected?: string }) {
  if (orientation === "horizontal") {
    return (
      <ol aria-label="Pipeline stages" className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
        {stages.map((s, i) => (
          <li key={i} className="contents">
            {i > 0 && (
              <span aria-hidden className="text-faint">
                →
              </span>
            )}
            <span className="flex items-center gap-2 rounded-md border border-border bg-panel px-3 py-2">
              <span className={s.state === "done" ? "text-good" : "text-muted"} aria-hidden>
                {s.state === "done" ? "✓" : s.state === "gate" ? "◆" : "○"}
              </span>
              <span className="sr-only">{stateWord[s.state]}: </span>
              <Name label={s.label} hrefFor={hrefFor} selected={selected} />
              {s.meta && <span className="text-xs text-muted">{s.meta}</span>}
              {s.note && <span className={`text-xs ${noteColor[s.note.tone]}`}>{s.note.text}</span>}
            </span>
          </li>
        ))}
      </ol>
    );
  }

  return (
    <ol aria-label="Pipeline stages" className="m-0 flex list-none flex-col gap-1.5 p-0">
      {stages.map((s, i) => (
        <li
          key={i}
          aria-current={s.state === "current" || s.state === "gate" ? "step" : undefined}
          className={[
            "flex items-center gap-2.5 rounded-[9px] border px-3 py-[11px]",
            s.state === "done" && "border-border bg-panel",
            s.state === "current" && "border-info bg-info/10",
            s.state === "gate" && "border-warn bg-warn/10",
            s.state === "pending" && "border-divider text-muted",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <Marker state={s.state} />
          <span className="sr-only">{stateWord[s.state]}: </span>
          <span className={`grow ${s.state === "gate" || s.state === "current" || selected === s.label ? "font-semibold" : ""}`}>
            <Name label={s.label} hrefFor={hrefFor} selected={selected} />
          </span>
          {s.meta && <span className="text-xs text-muted">{s.meta}</span>}
          {s.note && <span className={`text-xs ${noteColor[s.note.tone]}`}>{s.note.text}</span>}
        </li>
      ))}
    </ol>
  );
}
