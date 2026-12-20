"use client";

import { useId, useState } from "react";
import type { MockupScreen } from "@/lib/api/types";
import { IFRAME_HEIGHT, mockupDocument, screenWidthStyle, type ScreenWidth } from "@/lib/mockup";

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * The drawn screens of a Design document: one tab per screen, one iframe at a time, a Desktop / Phone width toggle.
 * The html is model-written, so it only ever goes into a sandbox with no allow-* tokens (no scripts, unique origin) under a strict CSP.
 */
export function DesignScreens({ screens }: { screens: MockupScreen[] }) {
  const [index, setIndex] = useState(0);
  const [width, setWidth] = useState<ScreenWidth>("desktop");
  const id = useId();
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
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${index}`} className="flex justify-center overflow-x-auto rounded-md border border-border bg-panel">
        <iframe
          key={`${index}`}
          sandbox=""
          srcDoc={mockupDocument(current.html)}
          title={`Design screen: ${current.name}`}
          referrerPolicy="no-referrer"
          loading="lazy"
          style={{ width: screenWidthStyle(width), height: IFRAME_HEIGHT, maxWidth: "100%" }}
          className="border-0 bg-white"
        />
      </div>
    </section>
  );
}
