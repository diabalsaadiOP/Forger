"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { PreviewState } from "@/lib/api/types";
import { previewStateAction, startPreviewAction, stopPreviewAction, type PreviewResult } from "./preview-actions";

const POLL_BUSY_MS = 1500;
const POLL_IDLE_MS = 5000;
const busy = (s: PreviewState["status"]) => s === "installing" || s === "starting";

/**
 * The project's running app, next to the chat. Starting it runs the project's dev server on this machine, so it only starts on a click and
 * shows the exact command first. The frame reloads by itself when files change (the dev server's hot reload).
 */
export function PreviewPanel({ projectId }: { projectId: string }) {
  const [state, setState] = useState<PreviewState>({ status: "stopped", logs: [] });
  const [error, setError] = useState<string>();
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [frame, setFrame] = useState(0);
  const [pending, start] = useTransition();

  const apply = useCallback((r: PreviewResult) => {
    if (r.error) setError(r.error);
    else {
      setError(undefined);
      if (r.state) setState(r.state);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const r = await previewStateAction(projectId);
      if (alive) apply(r);
    };
    void tick();
    const timer = setInterval(tick, busy(state.status) ? POLL_BUSY_MS : POLL_IDLE_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [projectId, state.status, apply]);

  const running = state.status === "running" && state.url;
  return (
    <section aria-label="Live preview" className="border-b border-border bg-panel px-5 py-3 md:px-8">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 text-[14px] font-semibold">Live preview</h2>
        <span role="status" className="text-[12.5px] text-muted">
          {state.status === "stopped" && "Not running"}
          {state.status === "installing" && "Installing dependencies…"}
          {state.status === "starting" && "Starting the dev server…"}
          {state.status === "running" && "Running"}
          {state.status === "failed" && "Could not start"}
        </span>
        {state.status === "stopped" || state.status === "failed" ? (
          <Button variant="secondary" className="h-8 px-3 text-[13px]" disabled={pending} onClick={() => start(async () => apply(await startPreviewAction(projectId)))}>
            Start preview
          </Button>
        ) : (
          <Button variant="secondary" className="h-8 px-3 text-[13px]" disabled={pending} onClick={() => start(async () => apply(await stopPreviewAction(projectId)))}>
            Stop
          </Button>
        )}
        {running && (
          <>
            <div role="group" aria-label="Device" className="flex gap-1">
              {(["desktop", "phone"] as const).map((d) => (
                <button key={d} type="button" aria-pressed={device === d} onClick={() => setDevice(d)} className="h-8 rounded-md border border-border px-2.5 text-[13px] capitalize aria-pressed:border-accent aria-pressed:text-accent focus-visible:outline-2 focus-visible:outline-accent">
                  {d}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setFrame((n) => n + 1)} className="h-8 rounded-md border border-border px-2.5 text-[13px] focus-visible:outline-2 focus-visible:outline-accent">
              Reload
            </button>
            <a href={state.url} target="_blank" rel="noopener noreferrer" className="text-[13px] text-accent underline-offset-2 hover:underline">
              Open in a tab<span className="sr-only"> (opens in a new tab)</span>
            </a>
          </>
        )}
      </div>
      {state.status === "stopped" && !error && <p className="m-0 mt-2 text-[12.5px] text-text3">Starting it runs this project&apos;s dev server on your computer, from its local folder.</p>}
      {state.commands && state.status !== "stopped" && (
        <p className="m-0 mt-2 text-[12.5px] text-text3">
          Running: {state.commands.map((c) => <code key={c} className="mr-2 rounded bg-bg2 px-1.5 py-0.5 font-mono text-[12px]">{c}</code>)}
        </p>
      )}
      {(error ?? state.error) && (
        <p role="alert" className="m-0 mt-2 break-words text-[13px] text-bad">
          {error ?? state.error}
        </p>
      )}
      {running && (
        <div className="mt-3 flex flex-wrap items-start gap-4">
          <iframe
            key={frame}
            title="Live preview of the app"
            src={state.url}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            className={`rounded-md border border-border bg-white ${device === "phone" ? "h-[640px] w-[360px] rounded-[22px]" : "h-[520px] w-full min-w-[320px] flex-1"}`}
          />
          {state.expoQr && (
            <div className="flex flex-col items-center gap-1.5 text-[12.5px] text-text3">
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made by the backend, not an optimizable image */}
              <img src={state.expoQr} alt="QR code that opens the app in Expo Go on your phone" width={160} height={160} className="rounded-md bg-white p-1" />
              <span>Scan with Expo Go (same Wi-Fi)</span>
              <code className="break-all font-mono text-[11.5px]">{state.expoUrl}</code>
            </div>
          )}
        </div>
      )}
      {state.logs.length > 0 && (
        <details className="mt-2 text-[12.5px] text-muted">
          <summary className="cursor-pointer">Log · {state.logs.length} lines</summary>
          <pre className="m-0 mt-1.5 max-h-48 overflow-auto rounded-md border border-border bg-bg2 p-2.5 font-mono text-[12px] leading-[1.5] text-text3">{state.logs.slice(-60).join("\n")}</pre>
        </details>
      )}
    </section>
  );
}
