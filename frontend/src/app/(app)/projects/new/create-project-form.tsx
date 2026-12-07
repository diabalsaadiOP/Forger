"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import type { Persona } from "@/lib/api/types";
import { createProjectAction, type CreateProjectState } from "./actions";

const field = "w-full min-w-0 rounded-md border border-border2 bg-field px-3 py-2.5 text-text";

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <span id={id} role="alert" className="text-[12.5px] text-bad">
      {message}
    </span>
  ) : null;
}

export function CreateProjectForm({ personas }: { personas: Persona[] }) {
  const [state, action, pending] = useActionState<CreateProjectState, FormData>(createProjectAction, {});
  const { errors = {}, values } = state;

  return (
    <Panel className="w-full max-w-[640px]">
      <form action={action} noValidate className="flex flex-col gap-[18px]">
        <label className="flex flex-col gap-1.5 text-[13px] text-muted">
          Name
          <input
            name="name"
            type="text"
            required
            maxLength={60}
            autoComplete="off"
            defaultValue={values?.name}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? "name-error" : "name-help"}
            className={`${field} ${errors.name ? "border-bad" : ""}`}
          />
          <FieldError id="name-error" message={errors.name} />
          <span id="name-help" className="text-[12.5px]">
            Up to 60 characters. The project address is made from it.
          </span>
        </label>

        <label className="flex flex-col gap-1.5 text-[13px] text-muted">
          Repository
          <input
            name="repoUrl"
            type="text"
            required
            autoComplete="off"
            spellCheck={false}
            placeholder="github.com/owner/repo"
            defaultValue={values?.repoUrl}
            aria-invalid={errors.repoUrl ? true : undefined}
            aria-describedby={errors.repoUrl ? "repo-error" : "repo-help"}
            className={`${field} font-mono text-[12.5px] ${errors.repoUrl ? "border-bad" : ""}`}
          />
          <FieldError id="repo-error" message={errors.repoUrl} />
          <span id="repo-help" className="text-[12.5px]">
            A GitHub repository: github.com/owner/repo or its https URL. You add the access token next.
          </span>
        </label>

        <label className="flex flex-col gap-1.5 text-[13px] text-muted">
          Persona
          <select name="personaId" defaultValue={values?.personaId || personas[0]?.id} aria-invalid={errors.personaId ? true : undefined} aria-describedby={errors.personaId ? "persona-error" : undefined} className={field}>
            {personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <FieldError id="persona-error" message={errors.personaId} />
        </label>

        {state.error && (
          <p role="alert" className="m-0 text-[13px] text-bad">
            {state.error}
          </p>
        )}

        <div className="flex flex-wrap gap-2.5">
          <Button type="submit" disabled={pending} className="disabled:opacity-60">
            {pending ? "Creating…" : "Create project"}
          </Button>
          <Link href="/projects" className={buttonClasses("secondary")}>
            Cancel
          </Link>
        </div>
      </form>
    </Panel>
  );
}
