import { Suspense } from "react";
import { connection } from "next/server";
import { api } from "@/lib/api";
import { ProjectsHeader } from "./projects-header";
import { ProjectsOverview } from "./projects-overview";
import { RecentRuns } from "./recent-runs";

async function ProjectsSection() {
  await connection(); // "now" differs per request
  const projects = await api.listProjects();
  return <ProjectsOverview projects={projects} now={new Date().toISOString()} />;
}

const skeleton = <div aria-hidden className="h-40 animate-pulse rounded-lg border border-border bg-panel" />;

export default function ProjectsPage() {
  return (
    <>
      <Suspense
        fallback={
          <>
            <ProjectsHeader />
            {skeleton}
          </>
        }
      >
        <ProjectsSection />
      </Suspense>
      <Suspense fallback={skeleton}>
        <RecentRuns />
      </Suspense>
    </>
  );
}
