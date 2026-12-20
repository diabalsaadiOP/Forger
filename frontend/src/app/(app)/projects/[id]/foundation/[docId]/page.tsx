import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { DesignScreens } from "@/components/ui/design-screens";
import { Markdown } from "@/components/ui/markdown";
import { Panel } from "@/components/ui/panel";
import { api } from "@/lib/api";
import { docStatus, formatKb } from "@/lib/documents";
import { timeAgo } from "@/lib/format";

async function Doc({ params }: Pick<PageProps<"/projects/[id]/foundation/[docId]">, "params">) {
  await connection();
  const { id, docId } = await params;
  const n = Number(docId);
  if (!Number.isInteger(n)) notFound();
  const [project, doc] = await Promise.all([api.getProject(id), api.getDocument(id, n)]);
  if (!project || !doc) notFound();

  return (
    <div className="flex flex-col gap-[22px]">
      <div>
        <nav aria-label="Breadcrumb" className="text-[13px] text-muted">
          <Link href="/projects">Projects</Link> / {project.name} / <Link href={`/projects/${id}/foundation`}>Foundation</Link> / <span aria-current="page">{doc.title}</span>
        </nav>
        <h1 className="m-0 mt-2 break-words text-[26px] font-semibold">{doc.title}</h1>
        <p className="m-0 mt-1.5 text-muted">
          {doc.kind === "upload" ? `Uploaded · ${formatKb(doc.chars)}` : docStatus(doc)} · updated {timeAgo(doc.updatedAt)} · read only
        </p>
      </div>
      {doc.screens && doc.screens.length > 0 && <DesignScreens screens={doc.screens} />}
      <Panel>
        <Markdown text={doc.content ?? ""} headingStart={2} />
      </Panel>
      <Link href={`/projects/${id}/foundation`} className="w-fit text-[13px] text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent">
        Back to Foundation
      </Link>
    </div>
  );
}

export default function DocPage({ params }: PageProps<"/projects/[id]/foundation/[docId]">) {
  return (
    <Suspense fallback={<div aria-hidden className="h-96 animate-pulse rounded-lg border border-border bg-panel" />}>
      <Doc params={params} />
    </Suspense>
  );
}
