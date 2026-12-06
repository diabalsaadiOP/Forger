import { api } from "@/lib/api";
import { NavLink } from "./nav-link";
import { UserMenu } from "./user-menu";

export function SidebarFrame({ children }: { children: React.ReactNode }) {
  return (
    <nav aria-label="Main" className="flex shrink-0 flex-col gap-1 border-b border-border bg-bg2 px-3.5 py-5 md:min-h-screen md:w-[232px] md:border-r md:border-b-0">
      <div className="flex items-center gap-2.5 px-2 pb-[18px] pt-1">
        <div className="flex size-[26px] items-center justify-center rounded-sm bg-accent font-bold text-onaccent">F</div>
        <span className="text-[15px] font-semibold">Forger</span>
      </div>
      {children}
    </nav>
  );
}

// shortcut: Chat and Settings link to planned routes that do not exist yet (they 404), build with their screens
const links = [
  { href: "/projects", label: "Projects" },
  { href: "/chat", label: "Chat" },
  { href: "/team/settings", label: "Settings" },
];

export async function Sidebar() {
  const { user, team } = await api.getSession();
  return (
    <SidebarFrame>
      {/* shortcut: team switcher is display-only, one team for now */}
      <button type="button" className="mb-3.5 flex items-center justify-between rounded-md border border-border bg-panel2 px-2.5 py-[9px] text-left">
        {team.name} <span aria-hidden className="text-muted">▾</span>
      </button>
      {links.map((l) => (
        <NavLink key={l.href} href={l.href}>
          {l.label}
        </NavLink>
      ))}
      <div className="grow" />
      <UserMenu name={user.name} role={user.role} />
    </SidebarFrame>
  );
}
