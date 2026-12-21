"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { MockupScreen } from "@/lib/api/types";
import { frameSize, mockupDocument, type ScreenWidth } from "@/lib/mockup";

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * The drawn screens of a Design document: one tab per screen, one iframe at a time, a Desktop / Phone width toggle.
 * The html is model-written, so it only ever goes into a sandbox with no allow-* tokens (no scripts, unique origin) under a strict CSP.
 */
export function DesignScreens({ screens }: { screens: MockupScreen[] }) {
  const [index, setIndex] = useState(0);
  const [width, setWidth] = useState<ScreenWidth>("desktop");
  const id = useId();
  const holder = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  // the desktop frame is shrunk to the width of its column (a resize observer: the column changes with the window and the side panels)
  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setAvailable(el.clientWidth));
    observer.observe(el);
    setAvailable(el.clientWidth);
    return () => observer.disconnect();
  }, []);
  const size = frameSize(width, available - 2);
  const current = screens[Math.min(index, screens.length - 1)];
  if (!current) return null;
  const btn = (on: boolean) => `h-8 rounded-md border px-3 text-[13px] ${on ? "border-accent bg-accent/10 font-semibold text-text" : "border-border2 text-text3"} ${focus}`;

  return (
    <section aria-label="Design screens" className="flex flex-col gap-3 rounded-[9px] border border-border bg-bg2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Screens" className="flex flex-wrap gap-1.5">
          {screens.map((s, i) => (
            <button key={`${i}-${s.name}`} type="button" role="tab" id={`${id}-tab-${i}`} aria-selected={i === index} aria-controls={`${id}-panel`} onClick={() => setIndex(i)} className={btn(i === index)}>
              {s.name}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Preview width" className="flex gap-1.5">
          {(["desktop", "phone"] as const).map((w) => (
            <button key={w} type="button" aria-pressed={width === w} onClick={() => setWidth(w)} className={btn(width === w)}>
              {w === "desktop" ? "Desktop" : "Phone"}
            </button>
          ))}
        </div>
      </div>
      <div ref={holder} id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${index}`} className="flex justify-center overflow-hidden rounded-md border border-border bg-panel">
        <div style={{ width: size.boxWidth, height: size.boxHeight }} className="relative shrink-0 overflow-hidden">
          <iframe
            key={`${index}`}
            sandbox=""
            srcDoc={mockupDocument(current.html)}
            title={`Design screen: ${current.name}`}
            referrerPolicy="no-referrer"
            loading="lazy"
            style={{ width: size.width, height: size.height, transform: `scale(${size.scale})`, transformOrigin: "top left", position: "absolute", insetInlineStart: 0, top: 0 }}
            className="border-0 bg-white"
          />
        </div>
      </div>
      <p className="m-0 text-[12.5px] text-muted">
        Shown at {width === "phone" ? "390 px wide" : "1280 px wide, shrunk to fit"}. {screens.length > 1 ? "Use the tabs to look at each screen." : ""} Nothing on a screen is clickable: it is a picture of the design.
      </p>
    </section>
  );
}
