import type { ReactNode } from "react";

export function SectionLabel({ children }: { children: ReactNode }) {
  return <h2 className="m-0 mb-3 text-xs font-semibold uppercase tracking-[0.06em] text-muted">{children}</h2>;
}
