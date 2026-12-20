import { Table } from "@/components/ui/table";
import type { UsageBySource } from "@/lib/api/types";
import { formatTokenCount } from "@/lib/format";

const AGENT: Record<string, string> = { foundation: "Foundation", architect: "Architect", dev: "Dev", qa: "QA", review: "Review", chat: "Chat" };
export const agentLabel = (source: string) => AGENT[source] ?? source;

/** Tokens per agent: used on the project usage page and in a run's side panel. */
export function UsageByAgent({ rows }: { rows: UsageBySource[] }) {
  if (rows.length === 0) return <p className="m-0 text-muted">No model calls yet.</p>;
  return (
    <Table>
      <thead>
        <tr>
          <th>Agent</th>
          <th className="text-right!">Calls</th>
          <th className="text-right!">In</th>
          <th className="text-right!">Out</th>
          <th className="text-right!">Total</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.source}>
            <td>{agentLabel(r.source)}</td>
            <td className="text-right">{r.calls}</td>
            <td className="text-right">{formatTokenCount(r.inputTokens)}</td>
            <td className="text-right">{formatTokenCount(r.outputTokens)}</td>
            <td className="text-right font-medium">{formatTokenCount(r.totalTokens)}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
