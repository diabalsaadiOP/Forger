"use client";

import { useRef } from "react";

export function UserMenu({ name, role }: { name: string; role: string }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const initials = name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

  function toggleTheme() {
    const root = document.documentElement;
    const next = root.dataset.theme === "light" ? "dark" : "light";
    if (next === "light") root.dataset.theme = "light";
    else delete root.dataset.theme;
    try {
      localStorage.setItem("theme", next);
    } catch {}
    menu.current?.removeAttribute("open");
  }

  return (
    <details ref={menu} className="relative border-t border-border">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 px-2 py-2.5 [&::-webkit-details-marker]:hidden">
        <span className="flex size-7 items-center justify-center rounded-full bg-avatar text-xs font-semibold">{initials}</span>
        <span>
          <span className="block font-medium">{name}</span>
          <span className="block text-xs capitalize text-muted">{role}</span>
        </span>
      </summary>
      <div className="absolute bottom-full left-0 right-0 mb-1 rounded-lg border border-border bg-panel p-1">
        <button type="button" onClick={toggleTheme} className="w-full cursor-pointer rounded-md px-2.5 py-2 text-left hover:bg-active">
          Switch theme
        </button>
      </div>
    </details>
  );
}
