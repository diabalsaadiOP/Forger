"use client";

import { useState, useTransition } from "react";
import { setStageModelAction } from "./actions";

const select = "h-9 rounded-md border border-border bg-bg2 px-2.5 text-[13px] text-text focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60";

/** One select that saves as soon as it changes; the new model is used the next time the stage runs. */
export function StageModelPicker({ projectId, runId, stage, current, options, disabled }: { projectId: string; runId: string; stage: string; current: string; options: { id: string; label: string }[]; disabled?: boolean }) {
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const shown = options.some((o) => o.id === value) ? options : [{ id: value, label: value }, ...options];
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex flex-wrap items-center gap-2.5 text-[13px] text-text3">
        Model for this stage
        <select
          value={value}
          disabled={disabled || pending}
          className={select}
          onChange={(e) => {
            const next = e.target.value;
            const before = value;
            setValue(next);
            setSaved(false);
            start(async () => {
              const r = await setStageModelAction(projectId, runId, stage, next);
              if (r.error) {
                setValue(before);
                setError(r.error);
              } else {
                setError(undefined);
                setSaved(true);
              }
            });
          }}
        >
          {shown.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <span role={error ? "alert" : "status"} className={`text-[12.5px] ${error ? "text-bad" : "text-muted"}`}>
        {error ?? (saved ? "Saved. It is used the next time this stage runs." : disabled ? "A finished run keeps the models it used." : "Used the next time this stage runs.")}
      </span>
    </div>
  );
}
