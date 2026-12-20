"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { chatActive, foundationActive, projectsActive, settingsActive, usageActive } from "@/lib/nav";

function Item({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`block rounded-[7px] px-2.5 py-[9px] ${active ? "bg-active font-medium text-text" : "text-muted hover:text-text"}`}
    >
      {children}
    </Link>
  );
}

/** Projects: active on every project page, a project's chat included, except its Settings, which has its own entry. */
export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const pathname = usePathname();
  return (
    <Item href={href} active={projectsActive(pathname)}>
      {children}
    </Item>
  );
}

/** The workspace chat, not tied to a project. */
export function ChatNavLink({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <Item href="/chat" active={chatActive(pathname)}>
      {children}
    </Item>
  );
}

/** Settings belong to a project: use the one being viewed, else the first project. */
export function SettingsNavLink({ fallbackProjectId, children }: { fallbackProjectId?: string; children: ReactNode }) {
  const projectId = useParams<{ id?: string }>().id ?? fallbackProjectId;
  const pathname = usePathname();
  // shortcut: with no projects there is nothing to open, so link to the list; add a project picker later
  const href = projectId ? `/projects/${projectId}/settings` : "/projects";
  return (
    <Item href={href} active={projectId ? settingsActive(pathname, href) : false}>
      {children}
    </Item>
  );
}

/** Token usage belongs to a project: use the one being viewed, else the first project. */
export function UsageNavLink({ fallbackProjectId, children }: { fallbackProjectId?: string; children: ReactNode }) {
  const projectId = useParams<{ id?: string }>().id ?? fallbackProjectId;
  const pathname = usePathname();
  const href = projectId ? `/projects/${projectId}/usage` : "/projects";
  return (
    <Item href={href} active={projectId ? usageActive(pathname, href) : false}>
      {children}
    </Item>
  );
}

/** Foundation documents belong to a project: use the one being viewed, else the first project. */
export function FoundationNavLink({ fallbackProjectId, children }: { fallbackProjectId?: string; children: ReactNode }) {
  const projectId = useParams<{ id?: string }>().id ?? fallbackProjectId;
  const pathname = usePathname();
  const href = projectId ? `/projects/${projectId}/foundation` : "/projects";
  return (
    <Item href={href} active={projectId ? foundationActive(pathname, href) : false}>
      {children}
    </Item>
  );
}
