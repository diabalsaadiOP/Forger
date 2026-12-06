import Link from "next/link";
import { connection } from "next/server";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { Table } from "@/components/ui/table";
import { api } from "@/lib/api";
import { runBadge, timeAgo } from "@/lib/format";

export async function RecentRuns() {
  await connection(); // timeAgo reads the clock, so render at request time
  const runs = await api.listRecentRuns();
  const now = new Date();

  return (
    <Panel as="section" padded={false} aria-labelledby="recent">
      <div className="flex items-center justify-between border-b border-border px-5 py-4">
        <h2 id="recent" className="m-0 text-[15px] font-semibold">
          Recent runs
        </h2>
        {/* shortcut: needs a project picker, links to the first project's new-run page until one exists */}
        {runs[0] && (
          <Link href={`/projects/${runs[0].projectId}/runs/new`} className="font-medium text-accent">
            New run →
          </Link>
        )}
      </div>
      {runs.length === 0 ? (
        <p className="m-0 px-5 py-6 text-muted">No runs yet. Start one from a project.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <th>Request</th>
              <th>Project</th>
              <th>Stage</th>
              <th>Branch</th>
              <th>Started</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => {
              const badge = runBadge(r);
              return (
                <tr key={r.id}>
                  <td>
                    <Link href={`/projects/${r.projectId}/runs/${r.id}`}>{r.request}</Link>
                  </td>
                  <td className="text-text3">{r.projectName}</td>
                  <td>
                    <Badge tone={badge.tone} dot>
                      {badge.label}
                    </Badge>
                  </td>
                  <td className="font-mono text-muted">{r.branch}</td>
                  <td className="text-muted">{timeAgo(r.startedAt, now)}</td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </Panel>
  );
}
