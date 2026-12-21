import type { ChatSource } from "./api/types";

// Everything here treats its input as untrusted: the sources come from a server that read graph content, and a link is only ever an
// internal path. The UI renders only what these functions return.

const KINDS = ["run", "decision", "artifact", "project", "web", "conversation"] as const;
const TITLE_MAX = 200;
const SUMMARY_MAX = 400;
const MAX_SOURCES = 40;

// An internal path: "/", or one or more segments of letters, digits and . _ ~ : - or %XX. No scheme, no "//", no "." or ".." segment, no query or hash.
const SEGMENT = /^(?:[A-Za-z0-9_~:-]|\.(?!\.?$)|%[0-9A-Fa-f]{2})+$/;
// The one query the server ever sends: opening an earlier chat (`/chat?thread=<id>`). Nothing else may follow the path.
const THREAD_QUERY = /^thread=[A-Za-z0-9_-]{1,100}$/;
export function safeHref(href: unknown): string | undefined {
  if (typeof href !== "string" || href.length > 300 || !href.startsWith("/")) return undefined;
  const [path = "", query, ...extra] = href.split("?");
  if (extra.length || (query !== undefined && !THREAD_QUERY.test(query))) return undefined;
  if (path === "/") return query === undefined ? href : undefined;
  const segments = path.slice(1).split("/");
  return segments.every((s) => SEGMENT.test(s)) ? href : undefined;
}

/** A web source address: only plain http(s) URLs become a link (never javascript:, data:, or one with credentials); anything else is text. */
export function safeWebUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > 2000 || /[\s\0]/.test(raw)) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || !u.hostname) return undefined;
  return u.href;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? clip(v, max) : undefined);

/** A well-formed source, or null. Unknown fields are dropped, text is bounded, `href` must be an internal path. */
export function sanitizeSource(raw: unknown): ChatSource | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const kind = KINDS.find((k) => k === r.kind);
  const n = r.n;
  const id = str(r.id, 100);
  const title = str(r.title, TITLE_MAX);
  if (!kind || typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 999 || !id || !title) return null;
  return {
    n,
    kind,
    id,
    title,
    summary: str(r.summary, SUMMARY_MAX),
    projectId: str(r.projectId, 100),
    projectName: str(r.projectName, TITLE_MAX),
    href: safeHref(r.href),
    url: kind === "web" ? safeWebUrl(r.url) : undefined,
    cited: r.cited === true,
  };
}

/** What the sources list shows. `legacy` rows are the plain strings of messages stored before sources were structured. */
export type SourceView = {
  key: string;
  n?: number;
  kind: ChatSource["kind"] | "legacy";
  title: string;
  summary?: string;
  projectName?: string;
  href?: string;
  /** Web sources: the validated http(s) address, shown as text and as an external link. */
  url?: string;
  cited: boolean;
};

/** Sources in the order given, duplicates by number dropped, malformed ones skipped, at most 40. */
export function normalizeSources(list: unknown): SourceView[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<number>();
  const out: SourceView[] = [];
  list.slice(0, MAX_SOURCES).forEach((item, i) => {
    if (typeof item === "string") {
      if (item.trim()) out.push({ key: `legacy-${i}`, kind: "legacy", title: clip(item, TITLE_MAX), cited: true });
      return;
    }
    const s = sanitizeSource(item);
    if (!s || seen.has(s.n)) return;
    seen.add(s.n);
    out.push({ key: `s-${s.n}`, n: s.n, kind: s.kind, title: s.title, summary: s.summary, projectName: s.projectName, href: s.href, url: s.url, cited: s.cited });
  });
  return out;
}

export type Segment = { type: "text"; text: string } | { type: "cite"; n: number };

/**
 * Splits text at `[n]` markers. Only an integer that exists in `valid` becomes a cite; every other bracket stays literal text.
 * Pure: the result is plain data that React renders as text, never as HTML.
 */
export function parseCitations(text: string, valid: Iterable<number>): Segment[] {
  const ok = new Set(valid);
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(/\[(\d{1,3})\]/g)) {
    const n = Number(m[1]);
    if (!ok.has(n)) continue;
    if (m.index > last) out.push({ type: "text", text: text.slice(last, m.index) });
    out.push({ type: "cite", n });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}

export const KIND_LABEL: Record<SourceView["kind"], string> = { run: "Run", decision: "Decision", artifact: "Artifact", project: "Project", web: "Web", conversation: "Chat", legacy: "Source" };
// Decorative glyphs; the word next to them carries the meaning.
export const KIND_ICON: Record<SourceView["kind"], string> = { run: "▶", decision: "◆", artifact: "▤", project: "▣", web: "◍", conversation: "✎", legacy: "•" };
