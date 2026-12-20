"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { deleteDocumentAction } from "./actions";

/** Two steps, so a document is not removed by one stray click. */
export function RemoveButton({ projectId, docId, title }: { projectId: string; docId: number; title: string }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  if (!confirming)
    return (
      <Button variant="secondary" onClick={() => setConfirming(true)} className="h-8 px-3 text-[13px] font-normal">
        Remove<span className="sr-only"> {title}</span>
      </Button>
    );
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      <Button
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await deleteDocumentAction(projectId, docId);
            if (r.error) setError(r.error);
            setConfirming(false);
          })
        }
        className="h-8 bg-bad px-3 text-[13px] text-onaccent disabled:opacity-60"
      >
        {pending ? "Removing…" : "Confirm remove"}
        <span className="sr-only"> {title}</span>
      </Button>
      <Button variant="secondary" disabled={pending} onClick={() => setConfirming(false)} className="h-8 px-3 text-[13px] font-normal">
        Cancel
      </Button>
      {error && (
        <span role="alert" className="w-full text-right text-[12.5px] text-bad">
          {error}
        </span>
      )}
    </span>
  );
}
