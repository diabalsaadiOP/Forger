import type { Tone } from "@/components/ui/badge";
import type { Project, RunSummary } from "./api/types";

export function timeAgo(iso: string, now: Date = new Date()): string {
  const mins = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

type BadgeInfo = { tone: Tone; label: string };

export function projectBadge(p: Project): BadgeInfo {
  if (p.status === "waiting") return { tone: "warn", label: `${p.waitingCount ?? 1} waiting for approval` };
  if (p.status === "running") return { tone: "info", label: p.activeStage ? `Running · ${p.activeStage}` : "Running" };
  return { tone: "good", label: "Idle" };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "41 min · 5 stages · 1 send-back" */
export function runStats(minutes: number, stages: number, sendBacks: number): string {
  return `${minutes} min · ${plural(stages, "stage")} · ${plural(sendBacks, "send-back")}`;
}

export function diffTotals(files: { added: number; removed: number }[]) {
  return files.reduce((t, f) => ({ added: t.added + f.added, removed: t.removed + f.removed }), { added: 0, removed: 0 });
}

export function runBadge(r: RunSummary): BadgeInfo {
  const tone: Tone = { waiting: "warn", running: "info", done: "good", failed: "bad" }[r.status] as Tone;
  return { tone, label: r.stage };
}

/** 950 -> "950", 12_400 -> "12.4k", 1_250_000 -> "1.25M": compact token counts for tiles and tables. */
export function formatTokenCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 999_500) return `${(n / 1000).toFixed(n < 10_000 ? 2 : 1).replace(/\.?0+$/, "")}k`;
  return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
}
