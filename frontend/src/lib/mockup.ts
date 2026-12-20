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
export const IFRAME_HEIGHT = 560;
/** The iframe's CSS width for the toggle: the full column, or a phone. */
export const screenWidthStyle = (mode: ScreenWidth) => (mode === "phone" ? `${PHONE_PX}px` : "100%");

/** "1 screen", "3 screens"; empty when there are none. */
export const screenCountLabel = (n: number | undefined) => (n && n > 0 ? `${n} ${n === 1 ? "screen" : "screens"}` : "");
