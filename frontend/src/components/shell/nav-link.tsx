"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import type { ReactNode } from "react";

const projectTools = /\/projects\/[^/]+\/(chat|settings)(\/|$)/;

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

/** Projects: active on every project page except the project's Chat and Settings, which have their own entries. */
export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const pathname = usePathname();
  return (
    <Item href={href} active={pathname.startsWith(href) && !projectTools.test(pathname)}>
      {children}
    </Item>
  );
}

/** Chat and Settings belong to a project: use the one being viewed, else the first project. */
export function ProjectNavLink({ tool, fallbackProjectId, children }: { tool: "chat" | "settings"; fallbackProjectId?: string; children: ReactNode }) {
  const projectId = useParams<{ id?: string }>().id ?? fallbackProjectId;
  const pathname = usePathname();
  // shortcut: with no projects there is nothing to open, so link to the list; add a project picker later
  const href = projectId ? `/projects/${projectId}/${tool}` : "/projects";
  return (
    <Item href={href} active={projectId ? pathname.startsWith(href) : false}>
      {children}
    </Item>
  );
}
