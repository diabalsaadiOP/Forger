import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Panel } from "@/components/ui/panel";
import { SectionLabel } from "@/components/ui/section-label";
import { api } from "@/lib/api";
import { INTERVIEW_PERSONA } from "@/lib/persona-input";
import { isLocalProject } from "@/lib/repo-label";
import { DangerZone } from "../../settings/danger-zone";
import { RunForm } from "./run-form";

async function NewRun({ params }: { params: Promise<{ id: string }> }) {
  await connection(); // the mock builds relative timestamps; real data is request-time too
  const { id } = await params;
  const setup = await api.getRunSetup(id);
  if (!setup) notFound();
  const { project, tools } = setup;

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="text-[13px] text-muted">
        <Link href="/projects">Projects</Link> / {project.name} / <span aria-current="page">New run</span>
      </nav>
      <h1 className="m-0 text-[26px] font-semibold tracking-[-0.01em]">New run</h1>

      <div className="flex flex-wrap items-start gap-6">
        <RunForm projectId={project.id} personas={setup.personas} roles={setup.roles} defaultPersonaId={project.persona.id || INTERVIEW_PERSONA} foundation={setup.foundation} />

        <aside aria-label="Run context" className="flex flex-[1_1_300px] flex-col gap-3.5">
          <Panel padded={false}>
            <div className="p-4">
              <SectionLabel>{isLocalProject(project) ? "Local folder" : "Repository"}</SectionLabel>
              <div className="break-all font-mono text-[12.5px]">{setup.repo}</div>
              <div className="mt-1.5 text-[12.5px] text-muted">
                Base <span className="font-mono text-text3">{setup.baseBranch}</span> · output to <span className="font-mono text-text3">{setup.nextBranch}</span>
              </div>
            </div>
          </Panel>
          <Panel padded={false}>
            <div className="p-4">
              <SectionLabel>Tools in this run</SectionLabel>
              <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
                <li className="flex justify-between gap-3">
                  <span>Skills</span>
                  <span className="text-muted">
                    {tools.skills.total} · {tools.skills.team} team, {tools.skills.project} project
                  </span>
                </li>
                <li className="flex justify-between gap-3">
                  <span>MCP servers</span>
                  <span className="text-muted">{tools.mcpServers.join(", ") || "None"}</span>
                </li>
                <li className="flex justify-between gap-3">
                  <span>Needs approval</span>
                  <span className="text-warn">{tools.needsApproval.join(", ") || "None"}</span>
                </li>
              </ul>
            </div>
          </Panel>
          <Panel padded={false}>
            <div className="p-4">
              <SectionLabel>From the knowledge graph</SectionLabel>
              {setup.similarRuns.length === 0 ? (
                <p className="m-0 text-[13px] text-muted">No similar accepted runs yet.</p>
              ) : (
                <>
                  <p className="m-0 mb-2.5 text-[13px] leading-normal text-text3">Similar accepted runs the factory will pass to the architect:</p>
                  <ul className="m-0 list-disc pl-[18px] text-[13px] leading-[1.7] text-text3">
                    {setup.similarRuns.map((r) => (
                      <li key={r.title}>
                        {r.project} · “{r.title}”{r.ref && ` (${r.ref})`}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </Panel>
        </aside>
      </div>

      {/* the same delete as in Settings: type the name to confirm */}
      <DangerZone projectId={project.id} name={project.name} inProgress={project.status !== "idle"} />
    </div>
  );
}

export default function NewRunPage({ params }: PageProps<"/projects/[id]/runs/new">) {
  return (
    <Suspense fallback={<div aria-hidden className="h-96 animate-pulse rounded-lg border border-border bg-panel" />}>
      <NewRun params={params} />
    </Suspense>
  );
}
