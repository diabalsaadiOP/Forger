import type { ReactNode } from "react";

export function ProjectsHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="m-0 text-[26px] font-semibold tracking-[-0.01em]">Projects</h1>
        <p className="mt-1.5 text-muted">Every project has a GitHub repository or a local git folder. Runs take a feature request to a reviewed branch.</p>
      </div>
      {children}
    </header>
  );
}
