"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const active = usePathname().startsWith(href);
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
