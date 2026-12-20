import { Badge } from "@/components/ui/badge";

// The mockup shows project scope in the accent colors, which Badge has no tone for.
export function ScopeBadge({ scope }: { scope: "team" | "project" }) {
  return scope === "team" ? (
    <Badge tone="info">Team</Badge>
  ) : (
    <span className="rounded-full bg-accent/10 px-[9px] py-[3px] text-xs text-accenttext">Project</span>
  );
}
