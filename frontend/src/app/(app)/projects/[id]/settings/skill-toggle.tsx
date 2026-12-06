"use client";

import { useOptimistic, useTransition } from "react";
import { setSkillEnabledAction } from "./actions";

export function SkillToggle({ projectId, skillId, name, enabled }: { projectId: string; skillId: string; name: string; enabled: boolean }) {
  const [optimistic, setOptimistic] = useOptimistic(enabled);
  const [, startTransition] = useTransition();
  return (
    <input
      type="checkbox"
      checked={optimistic}
      aria-label={`${name} enabled`}
      onChange={(e) => {
        const next = e.target.checked;
        startTransition(async () => {
          setOptimistic(next);
          await setSkillEnabledAction(projectId, skillId, next);
        });
      }}
      className="size-4 cursor-pointer accent-accent"
    />
  );
}
