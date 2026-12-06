import { Badge } from "@/components/ui/badge";
import { Table } from "@/components/ui/table";
import type { SettingsTab } from "@/lib/api/types";
import type { ResolvedItem } from "@/lib/settings";
import { SkillToggle } from "./skill-toggle";

// The mockup shows project scope in the accent colors, which Badge has no tone for.
function ScopeBadge({ scope }: { scope: "team" | "project" }) {
  return scope === "team" ? (
    <Badge tone="info">Team</Badge>
  ) : (
    <span className="rounded-full bg-accent/10 px-[9px] py-[3px] text-xs text-accenttext">Project</span>
  );
}

type Props = { projectId: string; tab: SettingsTab; itemLabel: string; detailLabel: string; items: ResolvedItem[] };

/** The one table every settings tab uses. Only skills have an enable switch for now. */
export function SettingsTable({ projectId, tab, itemLabel, detailLabel, items }: Props) {
  const switchable = tab === "skills";
  return (
    <Table>
      <thead>
        <tr>
          <th scope="col">{itemLabel}</th>
          <th scope="col">Description</th>
          <th scope="col">Scope</th>
          <th scope="col">{detailLabel}</th>
          {switchable && <th scope="col">On</th>}
        </tr>
      </thead>
      <tbody>
        {items.map((i) => (
          <tr key={i.id} className={i.overriddenBy ? "opacity-60" : undefined}>
            <td className="font-mono">{i.name}</td>
            <td className="text-text3">
              {i.description}
              {i.overriddenBy && <span className="ml-2 text-muted">Overridden by the project item</span>}
            </td>
            <td>
              <ScopeBadge scope={i.scope} />
            </td>
            <td className={i.detail ? "text-text3" : "text-muted"}>{i.detail ?? "—"}</td>
            {switchable && (
              <td>
                <SkillToggle projectId={projectId} skillId={i.id} name={i.name} enabled={i.enabled ?? false} />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
