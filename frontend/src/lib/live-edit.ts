import type { LiveJob, LiveOutcome } from "@/lib/api/types";

export const OUTCOME_LABEL: Record<LiveOutcome, string> = {
  committed: "Done",
  too_big: "Too big for a quick edit",
  unclear: "Needs an answer",
  rejected: "Not kept",
  nochange: "Nothing changed",
  undone: "Undone",
  failed: "Could not finish",
};

/** Colors back up the +/- sign, they are never the only signal. */
export type DiffLine = "add" | "del" | "hunk" | "meta" | "ctx";
export function diffLineKind(line: string): DiffLine {
  if (line.startsWith("+++") || line.startsWith("---")) return "meta";
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "ctx";
}

/** Polls fast while an edit runs (the diffs arrive as the model writes), slowly otherwise. */
export const pollMs = (jobs: LiveJob[]) => (jobs.some((j) => j.status === "running") ? 1000 : 8000);

/** Only a finished, kept change that is the newest one can be undone: the server refuses once the folder has moved on. */
export const canUndo = (job: LiveJob, jobs: LiveJob[]) => job.outcome === "committed" && jobs.filter((j) => j.outcome === "committed").at(-1)?.id === job.id;

/** The changes this edit made, as "3 files · +12 −4". */
export function changeTotals(job: LiveJob): string | null {
  const files = job.events.filter((e) => e.type === "file");
  if (!files.length) return null;
  const added = files.reduce((n, e) => n + (e.type === "file" ? e.added : 0), 0);
  const removed = files.reduce((n, e) => n + (e.type === "file" ? e.removed : 0), 0);
  return `${files.length} ${files.length === 1 ? "file" : "files"} · +${added} −${removed}`;
}
