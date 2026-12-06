"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { addSkillAction, type AddSkillState } from "./actions";

const field = "rounded-md border border-border2 bg-bg2 px-3 py-2.5 text-text";

export function AddSkillForm({ projectId }: { projectId: string }) {
  const [state, action, pending] = useActionState<AddSkillState, FormData>(addSkillAction.bind(null, projectId), {});

  return (
    <form action={action} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2.5">
        <label className="flex min-w-0 flex-[999_1_320px] flex-col gap-1.5 text-[13px] text-muted">
          Git URL of a skill repository
          <input
            name="gitUrl"
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://github.com/owner/skill-repo"
            defaultValue={state.url}
            aria-invalid={state.error ? true : undefined}
            aria-describedby={state.error ? "skill-url-error" : undefined}
            className={`${field} font-mono text-[12.5px] ${state.error ? "border-bad" : ""}`}
          />
        </label>
        <label className="flex flex-[1_1_160px] flex-col gap-1.5 text-[13px] text-muted">
          Scope
          <select name="scope" defaultValue="project" className={field}>
            <option value="project">This project</option>
            <option value="team">Whole team</option>
          </select>
        </label>
        <Button type="submit" disabled={pending} className="h-10 rounded-md disabled:opacity-60">
          {pending ? "Adding…" : "Add"}
        </Button>
      </div>
      {state.error && (
        <span id="skill-url-error" role="alert" className="text-[12.5px] text-bad">
          {state.error}
        </span>
      )}
      {state.added && (
        <span role="status" className="text-[12.5px] text-good">
          Added {state.added}.
        </span>
      )}
    </form>
  );
}
