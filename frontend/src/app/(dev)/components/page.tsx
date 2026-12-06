import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Panel } from "@/components/ui/panel";
import { StageList } from "@/components/ui/stage-list";
import { Table } from "@/components/ui/table";

// Dev-only preview of the shared components, to check both themes before the run screens exist.
export default function ComponentsPreview() {
  if (process.env.NODE_ENV === "production") notFound();

  return (
    <main className="mx-auto flex max-w-[1120px] flex-col gap-6 p-8">
      <h1 className="text-[26px] font-semibold">Components</h1>
      <Panel className="flex flex-wrap items-center gap-3">
        <Button>Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Badge tone="good">Idle</Badge>
        <Badge tone="warn">1 waiting for approval</Badge>
        <Badge tone="info">Running · QA</Badge>
        <Badge tone="bad">Failed</Badge>
        <Badge tone="warn" dot>Approval gate</Badge>
        <Chip>14 skills</Chip>
      </Panel>
      <Panel className="flex flex-wrap gap-8">
        <div className="w-60">
          <StageList
            stages={[
              { label: "Architect", state: "done", meta: "4m 10s" },
              { label: "Approve plan", state: "gate", meta: "You" },
              { label: "Dev", state: "current" },
              { label: "QA", state: "pending" },
              { label: "Review", state: "pending" },
            ]}
          />
        </div>
        <StageList
          orientation="horizontal"
          stages={[
            { label: "Architect", state: "done" },
            { label: "Approved by Diab", state: "done" },
            { label: "Dev", state: "done", meta: "2 attempts" },
            { label: "QA", state: "done", note: { text: "sent back once", tone: "warn" } },
            { label: "Review", state: "done" },
          ]}
        />
      </Panel>
      <Panel padded={false}>
        <Table>
          <thead>
            <tr><th>Name</th><th>Branch</th></tr>
          </thead>
          <tbody>
            <tr><td>Row</td><td className="font-mono text-muted">forger/run-1</td></tr>
          </tbody>
        </Table>
      </Panel>
    </main>
  );
}
