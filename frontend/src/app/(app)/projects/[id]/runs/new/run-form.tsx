"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import type { Persona, RoleSetup, RunSetup } from "@/lib/api/types";
import { foundationPreview } from "@/lib/foundation";
import { INTERVIEW_PERSONA } from "@/lib/persona-input";
import { MAX_REQUEST } from "@/lib/run-input";
import { takeRunRequest } from "@/lib/run-handoff";
import { startRunAction, type FormState } from "./actions";

const select = "w-full rounded-[7px] border border-border2 bg-field px-2 py-[7px] text-text";
const row = "grid grid-cols-[150px_1fr_1fr] items-center gap-3 px-4";

export function RunForm({ projectId, personas, roles, defaultPersonaId, foundation }: { projectId: string; personas: Persona[]; roles: RoleSetup[]; defaultPersonaId: string; foundation: RunSetup["foundation"] }) {
  const [persona, setPersona] = useState(defaultPersonaId);
  const [state, action, pending] = useActionState<FormState, FormData>(startRunAction.bind(null, projectId), {});
  const request = useRef<HTMLTextAreaElement>(null);

  // The chat's "Start a run from this" leaves its text in storage (see lib/run-handoff.ts).
  useEffect(() => {
    const text = takeRunRequest();
    if (text && request.current && !request.current.value) request.current.value = text.slice(0, MAX_REQUEST);
  }, []);

  return (
    <form action={action} className="flex min-w-0 flex-[999_1_520px] flex-col gap-[22px]">
      <div className="flex flex-col gap-2">
        <label htmlFor="req" className="font-semibold">
          Feature request
        </label>
        <textarea
          id="req"
          name="request"
          rows={5}
          ref={request}
          defaultValue={state.request}
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? "req-error req-help" : "req-help"}
          className={`resize-y rounded-[10px] border bg-panel p-3.5 leading-normal text-text ${state.error ? "border-bad" : "border-border2"}`}
        />
        {state.error && (
          <span id="req-error" role="alert" className="text-[12.5px] text-bad">
            {state.error}
          </span>
        )}
        <span id="req-help" className="text-[12.5px] text-muted">
          The architect turns this into a plan. You approve the plan before any code is written.
        </span>
      </div>

      <fieldset className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0">
        <legend className="mb-2.5 font-semibold">Persona</legend>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] gap-2.5">
          <label className="flex cursor-pointer gap-2.5 rounded-[10px] border border-border2 bg-panel p-3.5 has-checked:border-accent has-checked:bg-accent/8 has-focus-visible:outline-2 has-focus-visible:outline-accent">
            <input type="radio" name="persona" value={INTERVIEW_PERSONA} checked={persona === INTERVIEW_PERSONA} onChange={() => setPersona(INTERVIEW_PERSONA)} className="mt-0.5 accent-accent" />
            <span>
              <span className="block font-semibold">Interview-based</span>
              <span className="mt-[3px] block text-[12.5px] text-muted">Forger interviews you and writes the persona from your answers</span>
            </span>
          </label>
          {personas.map((p) => (
            <label
              key={p.id}
              className="flex cursor-pointer gap-2.5 rounded-[10px] border border-border2 bg-panel p-3.5 has-checked:border-accent has-checked:bg-accent/8 has-focus-visible:outline-2 has-focus-visible:outline-accent"
            >
              <input type="radio" name="persona" value={p.id} checked={persona === p.id} onChange={() => setPersona(p.id)} className="mt-0.5 accent-accent" />
              <span>
                <span className="block font-semibold">{p.name}</span>
                <span className="mt-[3px] block text-[12.5px] text-muted">{p.summary}</span>
              </span>
            </label>
          ))}
        </div>
        {defaultPersonaId === INTERVIEW_PERSONA && <p className="m-0 text-[12.5px] text-muted">This project has no persona yet. Its first run interviews you and writes one.</p>}
      </fieldset>

      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="mb-2.5 font-semibold">Before the Architect</legend>
        <div className="rounded-[10px] border border-border bg-panel">
          {foundationPreview(foundation?.documents ?? [], persona, foundation?.research).map((r, i, all) => (
            <div key={r.label} className={`grid grid-cols-[110px_1fr_auto] items-center gap-3 px-4 py-2.5 ${i < all.length - 1 ? "border-b border-divider" : ""}`}>
              <span className="font-medium">{r.label}</span>
              <span className="text-[12.5px] text-muted">{r.text}</span>
              <span className={`whitespace-nowrap text-[12.5px] ${r.runs ? "text-info" : "text-muted"}`}>
                <span aria-hidden>{r.runs ? "● " : "○ "}</span>
                {r.runs ? "Runs" : "Skipped unless needed"}
              </span>
            </div>
          ))}
        </div>
        <p className="m-0 mt-2 text-[12.5px] text-muted">Each of these ends at your approval and uses the Architect&apos;s model. Which documents a later run refreshes is decided from the size of the change.</p>
      </fieldset>

      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="mb-2.5 font-semibold">Pipeline</legend>
        <div className="overflow-x-auto rounded-[10px] border border-border bg-panel">
          <div className="min-w-[560px]">
            <div className={`${row} border-b border-border py-2.5 text-[12.5px] text-muted`}>
              <span>Role</span>
              <span>Model</span>
              <span>Pinned skills</span>
            </div>
            {roles.map((r, i) => (
              <div key={r.role}>
                <div className={`${row} py-3 ${i < roles.length - 1 || r.gate ? "border-b border-divider" : ""}`}>
                  <span className="font-medium">{r.label}</span>
                  <select name={`model-${r.role}`} aria-label={`${r.label.replace(/^\d · /, "")} model`} defaultValue={r.defaultModelId} className={select}>
                    {r.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <span className="font-mono text-xs text-text3">{r.pinnedSkills.join(", ")}</span>
                </div>
                {r.gate && (
                  <div className="flex items-center gap-2 border-b border-divider bg-warn/5 px-4 py-[9px] text-[12.5px] text-warn">
                    <span aria-hidden>◆</span> {r.gate}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </fieldset>

      <div className="flex items-center gap-2.5">
        <Button type="submit" disabled={pending} className="disabled:opacity-60">
          {pending ? "Starting…" : "Start run"}
        </Button>
        <Link href="/projects" className={buttonClasses("secondary")}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
