"use client";

import { useOptimistic, useState, useTransition } from "react";
import { setSkillEnabledAction } from "./actions";

export function SkillToggle({ projectId, skillId, name, enabled }: { projectId: string; skillId: string; name: string; enabled: boolean }) {
  const [optimistic, setOptimistic] = useOptimistic(enabled);
  const [error, setError] = useState<string>();
  const [, startTransition] = useTransition();
  return (
    <span className="inline-flex items-center gap-2">
      <input
        type="checkbox"
        checked={optimistic}
        aria-label={`${name} enabled`}
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          const next = e.target.checked;
          startTransition(async () => {
            setError(undefined);
            setOptimistic(next);
            const result = await setSkillEnabledAction(projectId, skillId, next);
            if (result.error) setError(result.error); // the optimistic value reverts when the transition ends
          });
        }}
        className="size-4 cursor-pointer accent-accent"
      />
      {error && (
        <span role="alert" className="text-xs text-bad">
          {error}
        </span>
      )}
    </span>
  );
}
