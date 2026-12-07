"use client";

import { useActionState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { SectionLabel } from "@/components/ui/section-label";
import { clearRepoTokenAction, saveRepoTokenAction, type RepoTokenState } from "./actions";

const field = "min-w-0 rounded-md border border-border2 bg-bg2 px-3 py-2.5 text-text";

// The token is never a prop, never state and never echoed: the input is uncontrolled and React clears it after the action.
export function RepoTokenForm({ projectId, tokenSet }: { projectId: string; tokenSet: boolean }) {
  const [saveState, save, saving] = useActionState<RepoTokenState, FormData>(saveRepoTokenAction.bind(null, projectId), {});
  const [removeState, remove, removing] = useActionState<RepoTokenState, FormData>(clearRepoTokenAction.bind(null, projectId), {});
  const error = saveState.error ?? removeState.error;

  return (
    <Panel as="section" aria-labelledby="repo-access" className="flex flex-col gap-3 px-5 py-[18px]">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <SectionLabel>
          <span id="repo-access">Repository access</span>
        </SectionLabel>
        <Badge tone={tokenSet ? "good" : "warn"}>{tokenSet ? "Token saved" : "No token"}</Badge>
      </div>
      <form action={save} className="flex flex-wrap items-end gap-2.5">
        <label className="flex min-w-0 flex-[999_1_320px] flex-col gap-1.5 text-[13px] text-muted">
          {tokenSet ? "Replace the GitHub token" : "GitHub token"}
          <input
            name="token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "repo-token-error" : "repo-token-help"}
            className={`${field} font-mono text-[12.5px] ${error ? "border-bad" : ""}`}
          />
        </label>
        <Button type="submit" disabled={saving || removing} className="h-10 rounded-md disabled:opacity-60">
          {saving ? "Saving…" : "Save"}
        </Button>
      </form>
      {tokenSet && (
        <form action={remove}>
          <Button type="submit" variant="secondary" disabled={saving || removing} className="disabled:opacity-60">
            {removing ? "Removing…" : "Remove"}
          </Button>
        </form>
      )}
      {error && (
        <span id="repo-token-error" role="alert" className="text-[12.5px] text-bad">
          {error}
        </span>
      )}
      <p id="repo-token-help" className="m-0 text-[12.5px] text-muted">
        Used to push the run&apos;s branch to this repository. It is stored encrypted and never shown again.
      </p>
    </Panel>
  );
}
