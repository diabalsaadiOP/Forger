"use client";

import { Fragment, useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmRemove } from "@/components/ui/confirm-remove";
import { Table } from "@/components/ui/table";
import { MAX_PERSONA_NAME, MAX_PERSONA_SUMMARY } from "@/lib/persona-input";
import type { ResolvedItem } from "@/lib/settings";
import { addPersonaAction, removePersonaAction, updatePersonaAction, type PersonaState } from "./actions";
import { ScopeBadge } from "./scope-badge";

const field = "rounded-md border border-border2 bg-bg2 px-3 py-2.5 text-text focus-visible:outline-2 focus-visible:outline-accent";

function Fields({ prefix, state, name, summary }: { prefix: string; state: PersonaState; name?: string; summary?: string }) {
  const e = state.errors ?? {};
  return (
    <>
      <label className="flex min-w-0 flex-col gap-1.5 text-[13px] text-muted">
        Name
        <input
          name="name"
          type="text"
          maxLength={MAX_PERSONA_NAME}
          autoComplete="off"
          defaultValue={state.values?.name ?? name}
          aria-invalid={e.name ? true : undefined}
          aria-describedby={e.name ? `${prefix}-name-error` : undefined}
          className={`${field} ${e.name ? "border-bad" : ""}`}
        />
        {e.name && (
          <span id={`${prefix}-name-error`} role="alert" className="text-[12.5px] text-bad">
            {e.name}
          </span>
        )}
      </label>
      <label className="flex min-w-0 flex-col gap-1.5 text-[13px] text-muted">
        Voice and rules
        <textarea
          name="summary"
          rows={4}
          maxLength={MAX_PERSONA_SUMMARY}
          defaultValue={state.values?.summary ?? summary}
          aria-invalid={e.summary ? true : undefined}
          aria-describedby={e.summary ? `${prefix}-summary-error` : undefined}
          className={`${field} ${e.summary ? "border-bad" : ""}`}
        />
        {e.summary && (
          <span id={`${prefix}-summary-error`} role="alert" className="text-[12.5px] text-bad">
            {e.summary}
          </span>
        )}
      </label>
    </>
  );
}

export function AddPersonaForm({ projectId }: { projectId: string }) {
  const [state, action, pending] = useActionState<PersonaState, FormData>(addPersonaAction.bind(null, projectId), {});
  return (
    <form action={action} key={state.done} className="flex flex-col gap-3">
      <p className="m-0 text-[13px] leading-normal text-text3">A persona is the voice and rules every agent follows for this project: how it writes, what it prefers, what it avoids.</p>
      <Fields prefix="add" state={state} />
      <label className="flex max-w-[240px] flex-col gap-1.5 text-[13px] text-muted">
        Scope
        <select name="scope" defaultValue="project" className={field}>
          <option value="project">This project</option>
          <option value="team">Whole team</option>
        </select>
      </label>
      {state.error && (
        <span role="alert" className="text-[12.5px] text-bad">
          {state.error}
        </span>
      )}
      {state.done && (
        <span role="status" className="text-[12.5px] text-good">
          Added {state.done}.
        </span>
      )}
      <div>
        <Button type="submit" disabled={pending} className="disabled:opacity-60">
          {pending ? "Adding…" : "Add persona"}
        </Button>
      </div>
    </form>
  );
}

function EditForm({ projectId, item, onDone }: { projectId: string; item: ResolvedItem; onDone: () => void }) {
  const [state, action, pending] = useActionState<PersonaState, FormData>(async (prev, fd) => {
    const next = await updatePersonaAction(projectId, item.id, prev, fd);
    if (next.done) onDone();
    return next;
  }, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <Fields prefix={`edit-${item.id}`} state={state} name={item.name} summary={item.description} />
      {state.error && (
        <span role="alert" className="text-[12.5px] text-bad">
          {state.error}
        </span>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending} className="h-9 disabled:opacity-60">
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button variant="secondary" onClick={onDone} className="h-9">
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The personas tab: the shared table's columns, plus Edit (inline) and a two-step Remove per row. */
export function PersonasTable({ projectId, items }: { projectId: string; items: ResolvedItem[] }) {
  const [editing, setEditing] = useState<string>();
  if (items.length === 0) return <p className="m-0 px-5 py-4 text-[13px] text-muted">No personas yet. Add one above, or approve the Authenticity document and Forger writes one.</p>;
  return (
    <Table>
      <thead>
        <tr>
          <th scope="col">Persona</th>
          <th scope="col">Voice and rules</th>
          <th scope="col">Scope</th>
          <th scope="col">Note</th>
          <th scope="col" className="text-right!">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {items.map((i) => (
          <Fragment key={i.id}>
            <tr className={i.overriddenBy ? "opacity-60" : undefined}>
              <td className="font-mono">{i.name}</td>
              <td className="whitespace-pre-line break-words text-text3">
                {i.description}
                {i.overriddenBy && <span className="ml-2 text-muted">Overridden by the project item</span>}
              </td>
              <td>
                <ScopeBadge scope={i.scope} />
              </td>
              <td className={i.detail ? "text-text3" : "text-muted"}>{i.detail ?? "—"}</td>
              <td className="whitespace-nowrap text-right">
                <span className="inline-flex flex-wrap items-center justify-end gap-2">
                  <Button variant="secondary" aria-expanded={editing === i.id} onClick={() => setEditing(editing === i.id ? undefined : i.id)} className="h-8 px-3 text-[13px] font-normal">
                    Edit<span className="sr-only"> {i.name}</span>
                  </Button>
                  <ConfirmRemove title={i.name} remove={() => removePersonaAction(projectId, i.id)} />
                </span>
              </td>
            </tr>
            {editing === i.id && (
              <tr>
                <td colSpan={5} className="bg-bg2">
                  <EditForm projectId={projectId} item={i} onDone={() => setEditing(undefined)} />
                </td>
              </tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </Table>
  );
}
