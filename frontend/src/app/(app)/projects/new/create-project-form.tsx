"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import type { Persona } from "@/lib/api/types";
import { INTERVIEW_PERSONA } from "@/lib/persona-input";
import { afterCreateHref, UPLOAD_ACCEPT, validateUpload } from "@/lib/documents";
import { uploadDocumentAction } from "../[id]/foundation/actions";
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
  const router = useRouter();
  const [useGithub, setUseGithub] = useState(false); // opt-in: with no repository the server makes a local git folder
  const [state, action, pending] = useActionState<CreateProjectState, FormData>(async (prev, formData) => {
    // The files go one by one after the project exists, so one big request never has to carry them all.
    const files = formData.getAll("documents").filter((f): f is File => f instanceof File && f.name !== "");
    formData.delete("documents");
    const name = String(formData.get("name") ?? "");
    const repoUrl = formData.has("repoUrl") ? String(formData.get("repoUrl")) : undefined;
    const personaId = String(formData.get("personaId") ?? "");
    const bad = files.map((f) => ({ f, error: validateUpload(f) })).find((x) => x.error);
    // shortcut: the chosen files are cleared when the form is shown again after an error; the user picks them again
    if (bad) return { values: { name, repoUrl, personaId }, errors: { documents: `${bad.f.name}: ${bad.error}` } };
    const created = await createProjectAction(prev, formData);
    if (!created.projectId) return created;
    let failed = 0;
    for (const file of files) {
      const body = new FormData();
      body.set("file", file);
      if ((await uploadDocumentAction(created.projectId, body)).error) failed++;
    }
    router.push(afterCreateHref(created.projectId, failed));
    return created;
  }, {});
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

        <div className="flex flex-col gap-2">
          <label className="flex w-fit items-center gap-2 text-[13px] text-text2">
            <input type="checkbox" checked={useGithub} onChange={(e) => setUseGithub(e.target.checked)} aria-describedby="local-help" className="size-4 accent-accent" />
            Connect a GitHub repository
          </label>
          <span id="local-help" className="text-[12.5px] text-muted">
            Without one, Forger keeps this project&apos;s code in a local git folder it creates for you (on this machine, under ~/forger-projects/&lt;name&gt;). Each run adds a branch you can merge.
          </span>
          {useGithub && (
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
          )}
        </div>

        <label className="flex flex-col gap-1.5 text-[13px] text-muted">
          Persona
          <select name="personaId" defaultValue={values?.personaId ?? INTERVIEW_PERSONA} aria-describedby="persona-help" className={field}>
            <option value={INTERVIEW_PERSONA}>Interview-based</option>
            {personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <span id="persona-help" className="text-[12.5px]">
            The voice and rules every agent follows. Interview-based: Forger interviews you and writes the persona from your answers. You can add or change personas in project settings.
          </span>
        </label>

        <label className="flex flex-col gap-1.5 text-[13px] text-muted">
          Documents (optional)
          <input
            name="documents"
            type="file"
            multiple
            accept={UPLOAD_ACCEPT}
            aria-invalid={errors.documents ? true : undefined}
            aria-describedby={errors.documents ? "documents-error documents-help" : "documents-help"}
            className={`${field} text-[13px] file:mr-3 file:rounded file:border-0 file:bg-panel2 file:px-3 file:py-1.5 file:text-text ${errors.documents ? "border-bad" : ""}`}
          />
          <FieldError id="documents-error" message={errors.documents} />
          <span id="documents-help" className="text-[12.5px]">
            A spec, a brief or notes about the product (.md, .markdown, .txt, .csv, .json, .pdf, .docx; 5 MB each). Forger reads them to learn the product and keeps them with the project.
          </span>
        </label>

        {state.error && (
          <p role="alert" className="m-0 text-[13px] text-bad">
            {state.error}
          </p>
        )}

        <div className="flex flex-wrap gap-2.5">
          <Button type="submit" disabled={pending || !!state.projectId} className="disabled:opacity-60">
            {pending || state.projectId ? "Creating…" : "Create project"}
          </Button>
          <Link href="/projects" className={buttonClasses("secondary")}>
            Cancel
          </Link>
        </div>
      </form>
    </Panel>
  );
}
