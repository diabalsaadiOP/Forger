export const POLL_MS = 3000;

/** Poll only while the run is working and the tab is visible; a waiting, finished or cancelled run needs no refresh. */
export function shouldPoll(status: string, tabHidden: boolean): boolean {
  return status === "running" && !tabHidden;
}

export type StatusPresentation = { tone: "good" | "warn" | "info" | "bad" | "muted"; icon: string; label: string };

/** Status as a word and an icon, never color alone. */
export function statusPresentation(status: string, stage: string, gate?: "answers" | "review"): StatusPresentation {
  switch (status) {
    case "waiting":
      return { tone: "warn", icon: "◆", label: gate === "answers" ? "Waiting for your answers" : gate === "review" ? "Waiting for your review" : "Waiting for your approval" };
    case "running":
      return { tone: "info", icon: "◐", label: `Running · ${stage}` };
    case "done":
      return { tone: "good", icon: "✓", label: "Complete" };
    case "failed":
      return { tone: "bad", icon: "✕", label: `Failed · ${stage}` };
    default:
      return { tone: "muted", icon: "○", label: "Cancelled" };
  }
}
