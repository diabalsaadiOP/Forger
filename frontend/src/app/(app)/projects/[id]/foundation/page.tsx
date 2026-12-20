import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Panel } from "@/components/ui/panel";
import { SectionLabel } from "@/components/ui/section-label";
import { Table } from "@/components/ui/table";
import { api } from "@/lib/api";
import { docStatus, failedCount, formatKb, splitDocs } from "@/lib/documents";
import { screenCountLabel } from "@/lib/mockup";
import { timeAgo } from "@/lib/format";
import { RemoveButton } from "./remove-button";
import { UploadForm } from "./upload-form";

const link = "text-accenttext underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent";

async function Foundation({ params, searchParams }: Pick<PageProps<"/projects/[id]/foundation">, "params" | "searchParams">) {
  await connection(); // "updated ... ago" depends on the clock
  const [{ id }, { failed: rawFailed }] = await Promise.all([params, searchParams]);
  const [project, docs] = await Promise.all([api.getProject(id), api.listDocuments(id)]);
  if (!project) notFound();
  const { foundation, research, uploads } = splitDocs(docs);
  const failed = failedCount(rawFailed);

  return (
    <div className="flex flex-col gap-[22px]">
      <div>
        <nav aria-label="Breadcrumb" className="text-[13px] text-muted">
          <Link href="/projects">Projects</Link> / {project.name} / <span aria-current="page">Foundation</span>
        </nav>
        <h1 className="m-0 mt-2 text-[26px] font-semibold">Foundation</h1>
        <p className="m-0 mt-1.5 text-muted">What Forger knows about this product. The three documents are written with you on the first run and approved by you; every agent reads them.</p>
      </div>

      {failed > 0 && (
        <p role="alert" className="m-0 rounded-md border border-bad/50 bg-panel px-3.5 py-2.5 text-[13px] text-text2">
          <span aria-hidden className="text-bad">✕ </span>
          The project was created, but {failed} {failed === 1 ? "document" : "documents"} could not be uploaded (an unsupported type, over 5 MB, or refused by the server). Add {failed === 1 ? "it" : "them"} again below.
        </p>
      )}

      <Panel as="section" aria-labelledby="docs-title" padded={false}>
        <div className="px-5 pt-[18px]">
          <SectionLabel>
            <span id="docs-title">Foundation documents</span>
          </SectionLabel>
        </div>
        <Table>
          <thead>
            <tr>
              <th scope="col">Document</th>
              <th scope="col">Status</th>
              <th scope="col">Updated</th>
            </tr>
          </thead>
          <tbody>
            {foundation.map(({ kind, label, doc }) => (
              <tr key={kind}>
                <td>
                  {doc ? (
                    <Link href={`/projects/${id}/foundation/${doc.id}`} className={link}>
                      {label}
                    </Link>
                  ) : (
                    label
                  )}
                </td>
                <td className={doc ? "text-good" : "text-muted"}>
                  <span aria-hidden>{doc ? "✓ " : "○ "}</span>
                  {docStatus(doc)}
                  {kind === "design" && screenCountLabel(doc?.screenCount) && <span className="text-muted"> · {screenCountLabel(doc?.screenCount)}</span>}
                </td>
                <td className="text-muted">{doc ? timeAgo(doc.updatedAt) : "–"}</td>
              </tr>
            ))}
            <tr>
              <td>
                {research ? (
                  <Link href={`/projects/${id}/foundation/${research.id}`} className={link}>
                    Research
                  </Link>
                ) : (
                  "Research"
                )}
                <div className="text-xs text-muted">Findings from the web that fill what the interview left open</div>
              </td>
              <td className={research ? "text-good" : "text-muted"}>
                <span aria-hidden>{research ? "✓ " : "○ "}</span>
                {docStatus(research)}
              </td>
              <td className="text-muted">{research ? timeAgo(research.updatedAt) : "–"}</td>
            </tr>
          </tbody>
        </Table>
      </Panel>

      <Panel as="section" aria-labelledby="uploads-title" padded={false}>
        <div className="flex flex-col gap-2 px-5 py-[18px]">
          <SectionLabel>
            <span id="uploads-title">Uploaded documents</span>
          </SectionLabel>
          <p className="m-0 text-[13.5px] leading-normal text-text3">
            Upload a spec, a brief or anything that explains the product. Forger reads it to learn your product, stores it with this project, and makes it searchable in chat.
          </p>
        </div>
        {uploads.length === 0 ? (
          <p className="m-0 border-t border-divider px-5 py-3.5 text-[13px] text-muted">No documents uploaded yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Size</th>
                <th scope="col">Updated</th>
                <th scope="col" className="text-right!">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {uploads.map((d) => (
                <tr key={d.id}>
                  <td className="break-all">
                    <Link href={`/projects/${id}/foundation/${d.id}`} className={link}>
                      {d.title}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap text-muted">{formatKb(d.chars)}</td>
                  <td className="whitespace-nowrap text-muted">{timeAgo(d.updatedAt)}</td>
                  <td className="text-right">
                    <RemoveButton projectId={id} docId={d.id} title={d.title} />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <div className="border-t border-divider px-5 py-4">
          <UploadForm projectId={id} />
        </div>
      </Panel>
    </div>
  );
}

export default function FoundationPage(props: PageProps<"/projects/[id]/foundation">) {
  return (
    <Suspense fallback={<div aria-hidden className="h-96 animate-pulse rounded-lg border border-border bg-panel" />}>
      <Foundation params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
