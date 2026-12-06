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

export function runBadge(r: RunSummary): BadgeInfo {
  const tone: Tone = { waiting: "warn", running: "info", done: "good", failed: "bad" }[r.status] as Tone;
  return { tone, label: r.stage };
}
