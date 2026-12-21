"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Panel } from "@/components/ui/panel";
import type { Project } from "@/lib/api/types";
import { projectBadge, timeAgo } from "@/lib/format";
import { personaLabel } from "@/lib/persona-input";
import { repoLabel, searchableText, truncateMiddle } from "@/lib/repo-label";
import { ProjectsHeader } from "./projects-header";

function NewProjectButton() {
  return (
    <Link href="/projects/new" className={buttonClasses()}>
      New project
    </Link>
  );
}

export function ProjectsOverview({ projects, now }: { projects: Project[]; now: string }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = projects.filter((p) => !q || p.name.toLowerCase().includes(q) || searchableText(p).includes(q));

  if (projects.length === 0) {
    return (
      <>
        <ProjectsHeader />
        <Panel className="flex flex-col items-center gap-3 py-12 text-center">
          <h2 className="m-0 text-[17px] font-semibold">No projects yet</h2>
          <p className="m-0 max-w-sm text-muted">Create a project and link a Git repo to start taking feature requests through the pipeline.</p>
          <NewProjectButton />
        </Panel>
      </>
    );
  }

  return (
    <>
      <ProjectsHeader>
        <div className="flex flex-wrap gap-2.5">
          <label className="flex h-[38px] items-center gap-2 rounded-md border border-border bg-panel px-3 text-muted">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search projects"
              aria-label="Search projects"
              className="w-[180px] border-0 bg-transparent text-text outline-none placeholder:text-muted"
            />
          </label>
          <NewProjectButton />
        </div>
      </ProjectsHeader>

      {shown.length === 0 ? (
        <p className="text-muted" role="status">
          No projects match “{query}”.
        </p>
      ) : (
        <section aria-label="Projects" className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-4">
          {shown.map((p) => {
            const badge = projectBadge(p);
            return (
              <Link
                key={p.id}
                href={`/projects/${p.id}/runs/new`}
                className="flex flex-col gap-3.5 rounded-lg border border-border bg-panel p-5 hover:border-border2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-base font-semibold">{p.name}</span>
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                </div>
                {(() => {
                  const repo = repoLabel(p);
                  return repo.kind === "local" ? (
                    <span className="flex min-w-0 items-baseline gap-2 text-[12.5px] text-muted" title={repo.text}>
                      <span className="shrink-0">{repo.label}</span>
                      <span className="min-w-0 font-mono">{truncateMiddle(repo.text, 38)}</span>
                    </span>
                  ) : (
                    <span className="font-mono text-[12.5px] text-muted">{repo.text}</span>
                  );
                })()}
                <div className="flex flex-wrap gap-1.5">
                  <Chip>Persona · {personaLabel(p.persona)}</Chip>
                  <Chip>{p.skillCount} skills</Chip>
                  <Chip>{p.mcpCount} MCP</Chip>
                </div>
                <div className="flex justify-between gap-2 border-t border-divider pt-3 text-[12.5px] text-muted">
                  {p.lastRun ? (
                    <>
                      <span>Last run: {p.lastRun.request}</span>
                      <span className="shrink-0">{timeAgo(p.lastRun.startedAt, new Date(now))}</span>
                    </>
                  ) : (
                    <span>No runs yet</span>
                  )}
                </div>
              </Link>
            );
          })}
        </section>
      )}
    </>
  );
}
