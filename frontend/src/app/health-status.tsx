"use client";

import { useEffect, useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

type Health = { status: string; uptime: number; timestamp: string };

export function HealthStatus() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API_URL}/api/health`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then(setHealth)
      .catch((e: Error) => setError(e.message));
  }, []);

  const state = error ? "down" : health ? "up" : "checking";
  const color = { up: "bg-emerald-500", down: "bg-red-500", checking: "bg-zinc-400" }[state];

  return (
    <div className="rounded-lg border border-zinc-200 p-6 dark:border-zinc-800" role="status" aria-live="polite">
      <div className="flex items-center gap-3">
        <span className={`h-3 w-3 rounded-full ${color}`} aria-hidden />
        <span className="font-medium">Backend: {state}</span>
      </div>
      <p className="mt-2 text-sm text-zinc-500">
        {error ? `Could not reach ${API_URL} (${error})` : health ? `Uptime ${health.uptime.toFixed(0)}s · ${health.timestamp}` : `Contacting ${API_URL}…`}
      </p>
    </div>
  );
}
