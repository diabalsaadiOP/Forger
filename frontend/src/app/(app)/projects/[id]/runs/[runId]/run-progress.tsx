"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { POLL_MS, shouldPoll } from "@/lib/run-poll";

/** Re-fetches the run page every few seconds while the run is working. Renders nothing. */
// shortcut: polling every 3 s, replace with the SSE stream GET /runs/:id/events in milestone 5
export function RunProgress({ status }: { status: string }) {
  const router = useRouter();
  useEffect(() => {
    // When the status changes, the page re-renders with the new status and this effect re-runs (or stops).
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      timer = shouldPoll(status, document.hidden) ? setInterval(() => router.refresh(), POLL_MS) : undefined;
    };
    const onVisibility = () => {
      start();
      if (timer) router.refresh(); // catch up at once when the tab comes back
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [status, router]);
  return null;
}
