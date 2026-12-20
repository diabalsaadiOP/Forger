import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Panel } from "@/components/ui/panel";
import { SectionLabel } from "@/components/ui/section-label";
import { Table } from "@/components/ui/table";
import { UsageByAgent } from "@/components/ui/usage-table";
import { api } from "@/lib/api";
import { formatTokenCount } from "@/lib/format";

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-[10px] border border-border bg-panel p-4">
      <SectionLabel>{label}</SectionLabel>
      <div className="mt-1 text-[26px] font-semibold">{value}</div>
      {hint && <div className="text-[12.5px] text-muted">{hint}</div>}
    </div>
  );
}

async function Usage({ params }: Pick<PageProps<"/projects/[id]/usage">, "params">) {
  await connection();
  const { id } = await params;
  const [project, usage, runs] = await Promise.all([api.getProject(id), api.getProjectUsage(id), api.listRecentRuns()]);
  if (!project || !usage) notFound();
  const requestOf = new Map(runs.filter((r) => r.projectId === id).map((r) => [r.id, r.request]));
  const { total } = usage;
  const avg = usage.runs.length ? Math.round(usage.runs.reduce((a, r) => a + r.totalTokens, 0) / usage.runs.length) : 0;

  return (
    <div className="flex flex-col gap-[22px]">
      <div>
        <nav aria-label="Breadcrumb" className="text-[13px] text-muted">
          <Link href="/projects">Projects</Link> / {project.name} / <span aria-current="page">Usage</span>
        </nav>
        <h1 className="m-0 mt-2 text-[26px] font-semibold">Token usage</h1>
        <p className="m-0 mt-1.5 text-muted">What the models used for this project: every agent call and chat reply. Calls that failed report nothing, so these are a floor, not a bill.</p>
      </div>

      <section aria-label="Totals" className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3.5">
        <Tile label="Total" value={formatTokenCount(total.totalTokens)} hint={`${total.calls} model calls`} />
        <Tile label="Input" value={formatTokenCount(total.inputTokens)} />
        <Tile label="Output" value={formatTokenCount(total.outputTokens)} />
        <Tile label="Per run (average)" value={formatTokenCount(avg)} hint={`${usage.runs.length} ${usage.runs.length === 1 ? "run" : "runs"}`} />
      </section>

      <Panel>
        <SectionLabel>By agent</SectionLabel>
        <UsageByAgent rows={usage.bySource} />
      </Panel>

      <Panel>
        <SectionLabel>By prompt (one row per run)</SectionLabel>
        {usage.runs.length === 0 ? (
          <p className="m-0 text-muted">No runs have used tokens yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Prompt</th>
                <th className="text-right!">Calls</th>
                <th className="text-right!">In</th>
                <th className="text-right!">Out</th>
                <th className="text-right!">Total</th>
              </tr>
            </thead>
            <tbody>
              {usage.runs.map((r) => (
                <tr key={r.runId}>
                  <td>
                    <Link href={`/projects/${id}/runs/${r.runId}`} className="text-accenttext">
                      {requestOf.get(r.runId) ?? r.runId}
                    </Link>
                  </td>
                  <td className="text-right">{r.calls}</td>
                  <td className="text-right">{formatTokenCount(r.inputTokens)}</td>
                  <td className="text-right">{formatTokenCount(r.outputTokens)}</td>
                  <td className="text-right font-medium">{formatTokenCount(r.totalTokens)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function UsagePage({ params }: PageProps<"/projects/[id]/usage">) {
  return (
    <Suspense fallback={<div aria-hidden className="h-96 animate-pulse rounded-lg border border-border bg-panel" />}>
      <Usage params={params} />
    </Suspense>
  );
}
