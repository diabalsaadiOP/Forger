"use client";

import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { UPLOAD_ACCEPT, validateUpload } from "@/lib/documents";
import { uploadDocumentAction, type UploadResult } from "./actions";

/** Picks files, checks each, sends them one by one and lists what happened to every file. */
export function UploadForm({ projectId }: { projectId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [results, setResults] = useState<UploadResult[]>([]);
  const [pending, start] = useTransition();

  function submit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const files = Array.from(input.current?.files ?? []);
    if (files.length === 0) return setResults([{ name: "(no file)", error: "Choose at least one file." }]);
    start(async () => {
      const done: UploadResult[] = [];
      for (const file of files) {
        const error = validateUpload(file);
        if (error) done.push({ name: file.name, error });
        else {
          const body = new FormData();
          body.set("file", file);
          done.push(await uploadDocumentAction(projectId, body));
        }
        setResults([...done]);
      }
      if (input.current) input.current.value = "";
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label htmlFor="documents" className="text-[13px] text-muted">
        Documents to upload (.md, .markdown, .txt, .csv, .json, .pdf, .docx; 5 MB each)
      </label>
      <input
        ref={input}
        id="documents"
        type="file"
        multiple
        accept={UPLOAD_ACCEPT}
        className="w-full min-w-0 rounded-md border border-border2 bg-field px-3 py-2 text-[13px] text-text file:mr-3 file:rounded file:border-0 file:bg-panel2 file:px-3 file:py-1.5 file:text-text"
      />
      <div>
        <Button type="submit" disabled={pending} className="disabled:opacity-60">
          {pending ? "Uploading…" : "Upload"}
        </Button>
      </div>
      {results.length > 0 && (
        <ul aria-label="Upload results" aria-live="polite" className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
          {results.map((r, i) => (
            <li key={i} className={`flex flex-wrap gap-x-2 ${r.error ? "text-bad" : "text-good"}`}>
              <span aria-hidden>{r.error ? "✕" : "✓"}</span>
              <span className="break-all font-medium">{r.name}</span>
              <span>{r.error ? `Not uploaded: ${r.error}` : "Uploaded"}</span>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
