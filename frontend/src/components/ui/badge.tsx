import type { ReactNode } from "react";

export type Tone = "good" | "warn" | "info" | "bad";

// Full class strings so Tailwind can see them. Status is always a word, never color alone.
const pill: Record<Tone, string> = {
  good: "text-good bg-good/10",
  warn: "text-warn bg-warn/10",
  info: "text-info bg-info/10",
  bad: "text-bad bg-bad/10",
};
const dotText: Record<Tone, string> = { good: "text-good", warn: "text-warn", info: "text-info", bad: "text-bad" };
const dotFill: Record<Tone, string> = { good: "bg-good", warn: "bg-warn", info: "bg-info", bad: "bg-bad" };

/** `dot` renders the plain "● Label" form used inside tables instead of a pill. */
export function Badge({ tone, dot = false, children }: { tone: Tone; dot?: boolean; children: ReactNode }) {
  if (dot) {
    return (
      <span className={`inline-flex items-center gap-1.5 ${dotText[tone]}`}>
        <span aria-hidden className={`size-2.5 rounded-full ${dotFill[tone]}`} />
        {children}
      </span>
    );
  }
  return <span className={`rounded-full px-[9px] py-[3px] text-xs ${pill[tone]}`}>{children}</span>;
}
