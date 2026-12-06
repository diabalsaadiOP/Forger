import type { ReactNode } from "react";

export function Chip({ children }: { children: ReactNode }) {
  return <span className="rounded-sm border border-border2 px-2 py-[3px] text-xs text-text3">{children}</span>;
}
