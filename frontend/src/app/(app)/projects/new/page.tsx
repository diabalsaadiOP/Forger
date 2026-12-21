import Link from "next/link";
import { Suspense } from "react";
import { api } from "@/lib/api";
import { CreateProjectForm } from "./create-project-form";

async function Form() {
  return <CreateProjectForm personas={await api.listPersonas()} />;
}

export default function NewProjectPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <nav aria-label="Breadcrumb" className="text-[13px] text-muted">
          <Link href="/projects">Projects</Link> / <span aria-current="page">New project</span>
        </nav>
        <h1 className="m-0 mt-2 text-[26px] font-semibold tracking-[-0.01em]">New project</h1>
        <p className="m-0 mt-1.5 text-muted">A GitHub repository is optional: without one, Forger creates a local git folder for the project. Runs take a feature request to a reviewed branch; documents you add here teach Forger the product.</p>
      </div>
      <Suspense fallback={<div aria-hidden className="h-72 max-w-[640px] animate-pulse rounded-lg border border-border bg-panel" />}>
        <Form />
      </Suspense>
    </div>
  );
}
