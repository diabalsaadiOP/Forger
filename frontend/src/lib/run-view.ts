import type { RunDetail, RunResult } from "./api/types";

/** Branch links are rendered only for plain https URLs on GitHub itself: no credentials, no port, no look-alike host. */
export function safeGithubUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  if (u.hostname !== "github.com" && u.hostname !== "www.github.com") return null;
  return u.href;
}

export type QaCommand = { command: string; exitCode: number; timedOut: boolean };

/** Exit code as words and an icon, never color alone. */
export function exitPresentation(c: QaCommand): { icon: string; label: string; ok: boolean } {
  if (c.timedOut) return { icon: "◷", label: "timed out", ok: false };
  return c.exitCode === 0 ? { icon: "✓", label: "exit 0", ok: true } : { icon: "✕", label: `exit ${c.exitCode}`, ok: false };
}

/** QA tone follows the evidence, not the model's tone: a failed command is bad, nothing run is a warning. */
export function qaTone(run: Pick<RunDetail, "mode">, qa: RunResult["qa"]): "good" | "warn" | "bad" {
  if (run.mode !== "sandbox") return "good"; // text mode and seeded runs: as before
  const commands = qa.commands ?? [];
  if (commands.some((c) => c.timedOut || c.exitCode !== 0)) return "bad";
  if (commands.length === 0 || /^no tests were run/i.test(qa.headline)) return "warn";
  return "good";
}

export type RunOutcome =
  | { kind: "pushed"; url: string }
  | { kind: "pushed-unsafe"; text: string } // a branchUrl that is not a GitHub https URL: shown as text, never linked
  | { kind: "not-pushed"; reason?: string } // sandbox run, nothing pushed
  | { kind: "local"; branch?: string; path?: string; applied?: boolean } // a branch created inside the project's local git folder (nothing pushed)
  | { kind: "proposal" } // text mode, as before
  | { kind: "legacy" }; // seeded or mock run: the old link built from repoUrl

/** The backend's notice for a local project: "Created the branch forger/run-N in the local project folder (<path>)." then either "Its files are now in the folder." or "The folder was not changed (<why>). Merge it there when you like it." */
export function localBranch(notice: string | undefined): { branch?: string; path?: string; applied: boolean } | null {
  if (!notice || !/in the local project folder/i.test(notice)) return null;
  return { branch: /Created the branch (\S+) in the local/i.exec(notice)?.[1], path: /local project folder \((.+?)\)\./i.exec(notice)?.[1], applied: /files are now in the folder/i.test(notice) };
}

/** `git -C "<path>" merge <branch>`, with the path quoted for a POSIX shell. */
export function mergeCommand(path: string, branch: string): string {
  return `git -C "${path.replace(/(["\\$`])/g, "\\$1")}" merge ${branch}`;
}

/** Which branch note or link a finished run gets. */
export function runOutcome(run: Pick<RunDetail, "mode" | "branchPushed" | "notice">, result: Pick<RunResult, "branchUrl">): RunOutcome {
  if (run.mode === "sandbox") {
    if (result.branchUrl) {
      const url = safeGithubUrl(result.branchUrl);
      return url ? { kind: "pushed", url } : { kind: "pushed-unsafe", text: result.branchUrl };
    }
    const local = localBranch(run.notice);
    if (local && run.branchPushed === true) return { kind: "local", ...local };
    return { kind: "not-pushed", reason: run.notice };
  }
  return run.branchPushed === false ? { kind: "proposal" } : { kind: "legacy" };
}

/** Plain download link for the stored patch; the API base comes from the same env var the http client uses. */
export function patchUrl(apiBase: string | undefined, runId: string): string {
  return `${(apiBase ?? "http://localhost:4000").replace(/\/+$/, "")}/api/runs/${encodeURIComponent(runId)}/patch`;
}

export type WorkingCopy ={ title: string; body: string };

/** Heading and sentence for the "working" panel, from the stage and its meta (the phase the backend reports). */
export function workingCopy(stage: string, meta?: string): WorkingCopy {
  const t = `${meta ?? ""} ${stage}`;
  // The foundation steps first: "reviewing answers" must not read as the Review agent.
  if (/^(interview|research|business|authenticity|design)$/i.test(stage.trim())) return { title: `${stage} is working`, body: "This page updates by itself when the stage changes." };
  if (/prepar|sandbox/i.test(t)) return { title: "Preparing the sandbox", body: "Forger is cloning the repository into an isolated sandbox." };
  if (/install/i.test(t)) return { title: "Installing dependencies", body: "The project's dependencies are installed once, then the network is switched off for everything that runs after." };
  if (/publish/i.test(t)) return { title: "Publishing the branch", body: "The change is applied to a new branch and pushed to the repository." };
  if (/\bqa\b/i.test(t)) return { title: "QA is running the tests", body: "QA finds the project's test command and runs it in the sandbox. The result comes from what actually ran." };
  if (/review/i.test(t)) return { title: "Review is reading the change", body: "Review checks the real diff and either approves it or sends it back to Dev." };
  if (/\bdev\b/i.test(t)) return { title: "Dev is working", body: "Dev reads the real code, edits files and runs commands in the sandbox." };
  if (/architect/i.test(t)) return { title: "The architect is writing the plan", body: "It reads your request and the project's code and decisions, then proposes a plan for you to approve." };
  return { title: `${stage} is working`, body: "This page updates by itself when the stage changes." };
}

/** A failed or cancelled run can be resumed where it stopped. */
export const canResume = (status: string) => status === "failed" || status === "cancelled";
