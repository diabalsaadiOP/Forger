// Design screens are HTML written by a model. They are shown only inside <iframe sandbox="" srcDoc=...> (no scripts, unique origin).
// The server already makes the html inert; this adds a Content Security Policy as defense in depth.

export const MOCKUP_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";
const META = `<meta http-equiv="Content-Security-Policy" content="${MOCKUP_CSP}">`;

/** The html with the policy as the first thing in its head. A head is added when there is none; any <base> tag is removed. */
export function mockupDocument(html: string): string {
  const source = html.replace(/<base\b[^>]*>/gi, "");
  const head = /<head\b[^>]*>/i.exec(source);
  if (head) return source.slice(0, head.index + head[0].length) + META + source.slice(head.index + head[0].length);
  const root = /<html\b[^>]*>/i.exec(source);
  if (root) return `${source.slice(0, root.index + root[0].length)}<head>${META}</head>${source.slice(root.index + root[0].length)}`;
  return `<!doctype html><html><head>${META}</head><body>${source}</body></html>`;
}

export type ScreenWidth = "desktop" | "phone";
export const PHONE_PX = 390;
export const PHONE_HEIGHT = 780;
/** The desktop frame is drawn at a real laptop size and shrunk to fit the column, so the whole page layout is visible, not a corner of it. */
export const DESKTOP_PX = 1280;
export const DESKTOP_HEIGHT = 860;
/** How much to shrink the desktop frame to fit a column `containerPx` wide: never above 1, never nonsense for a zero or missing width. */
export const fitScale = (containerPx: number, designPx: number = DESKTOP_PX): number => (Number.isFinite(containerPx) && containerPx > 0 ? Math.min(1, containerPx / designPx) : 1);
/** The frame's logical size for a mode, and the size it takes on screen after scaling. */
export function frameSize(mode: ScreenWidth, containerPx: number): { width: number; height: number; scale: number; boxWidth: number; boxHeight: number } {
  if (mode === "phone") return { width: PHONE_PX, height: PHONE_HEIGHT, scale: 1, boxWidth: PHONE_PX, boxHeight: PHONE_HEIGHT };
  const scale = fitScale(containerPx);
  return { width: DESKTOP_PX, height: DESKTOP_HEIGHT, scale, boxWidth: Math.round(DESKTOP_PX * scale), boxHeight: Math.round(DESKTOP_HEIGHT * scale) };
}

/** "1 screen", "3 screens"; empty when there are none. */
export const screenCountLabel = (n: number | undefined) => (n && n > 0 ? `${n} ${n === 1 ? "screen" : "screens"}` : "");
