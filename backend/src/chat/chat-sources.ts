// Provenance for chat answers. Sources are computed here, from what the tools returned in one request. The model never writes one:
// it only cites numbers it saw in a tool result, and `applyCitations` throws away any number that is not in the list.

export type ChatSourceKind = 'run' | 'decision' | 'artifact' | 'project' | 'web' | 'conversation';

export type ChatSource = {
  n: number;
  kind: ChatSourceKind;
  id: string;
  title: string;
  summary?: string;
  projectId?: string;
  projectName?: string;
  /** Internal path computed by the server, never a URL taken from node content. */
  href?: string;
  /** Web sources only: the http(s) address a search returned. It is the only external link, and it is shown as plain text and a link the user chooses to open. */
  url?: string;
  /** False when the model consulted the source but did not cite it in the answer. */
  cited: boolean;
};

export type SourceCandidate = {
  kind: ChatSourceKind;
  /** Web sources: the result's address (http or https only; anything else is dropped). */
  url?: string;
  id: string;
  title: string;
  summary?: string;
  projectId?: string;
  projectName?: string;
  /** The run a decision or artifact belongs to (a run's own id is its `id`). */
  runId?: string;
};

export const TITLE_MAX = 200;
export const SUMMARY_MAX = 400;
export const MAX_SOURCES = 40;

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// Letters, digits, dot, underscore, colon and dash only: nothing that can start a scheme, escape a path or carry markup.
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const safe = (s: string | undefined): s is string => typeof s === 'string' && SAFE_ID.test(s);

/** The address of a web result: http or https, bounded, otherwise nothing. */
export function webUrl(u: string | undefined): string | undefined {
  if (!u || u.length > 500) return undefined;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Internal path of a source, or undefined when the ids needed for it are missing or not plain identifiers. */
export function sourceHref(c: Pick<SourceCandidate, 'kind' | 'id' | 'projectId' | 'runId'>): string | undefined {
  if (c.kind === 'web') return undefined;
  // an earlier chat: its own page (a project's chat, or the workspace chat) opened on that conversation
  if (c.kind === 'conversation') return safe(c.id) ? (safe(c.projectId) ? `/projects/${encodeURIComponent(c.projectId)}/chat?thread=${encodeURIComponent(c.id)}` : `/chat?thread=${encodeURIComponent(c.id)}`) : undefined;
  if (c.kind === 'project') return safe(c.id) ? `/projects/${encodeURIComponent(c.id)}` : undefined;
  const runId = c.kind === 'run' ? c.id : c.runId;
  if (!safe(c.projectId) || !safe(runId)) return undefined;
  return `/projects/${encodeURIComponent(c.projectId)}/runs/${encodeURIComponent(runId)}`;
}

/** Collects the sources of one reply: deduplicated, numbered 1..n in the order they were first shown to the model. */
export class SourceCollector {
  private readonly list: ChatSource[] = [];
  private readonly byKey = new Map<string, ChatSource>();

  /** The numbered source, or undefined when the cap is reached (the model is then not shown the item). */
  add(c: SourceCandidate): ChatSource | undefined {
    const key = `${c.kind}:${c.id}`;
    const known = this.byKey.get(key);
    if (known) return known;
    if (this.list.length >= MAX_SOURCES) return undefined;
    const href = c.kind === 'web' ? undefined : sourceHref(c);
    const url = c.kind === 'web' ? webUrl(c.url) : undefined;
    if (c.kind === 'web' && !url) return undefined; // a web source without a valid address is not a source
    const source: ChatSource = {
      n: this.list.length + 1,
      kind: c.kind,
      id: clip(c.id, 100),
      title: clip(c.title.trim() || c.id, TITLE_MAX),
      ...(c.summary ? { summary: clip(c.summary, SUMMARY_MAX) } : {}),
      ...(c.projectId ? { projectId: clip(c.projectId, 100) } : {}),
      ...(c.projectName ? { projectName: clip(c.projectName, TITLE_MAX) } : {}),
      ...(href ? { href } : {}),
      ...(url ? { url } : {}),
      cited: false,
    };
    this.list.push(source);
    this.byKey.set(key, source);
    return source;
  }

  get sources(): ChatSource[] {
    return this.list.map((s) => ({ ...s }));
  }
}

// `[3]`, `[1, 2]`, `[1][2]`: a bracket group of one to three digit integers.
const MARKER_GROUP = /([ \t]?)\[(\d{1,3}(?:[ \t]*,[ \t]*\d{1,3})*)\]/g;

/**
 * Validates the `[n]` markers of the final text against the sources. A number that is not in the list is removed from the text;
 * a group keeps its valid numbers (written as `[1][2]`). A source whose number survives is `cited`, the others stay as consulted.
 * shortcut: a `[1]` inside a code block is treated as a marker; skip fenced code when answers start to contain indexing code.
 */
export function applyCitations(text: string, sources: ChatSource[]): { text: string; sources: ChatSource[] } {
  const valid = new Set(sources.map((s) => s.n));
  const cited = new Set<number>();
  const out = text.replace(MARKER_GROUP, (_m, lead: string, group: string) => {
    const numbers = [...new Set(group.split(',').map((x) => Number(x.trim())))].filter((n) => valid.has(n));
    for (const n of numbers) cited.add(n);
    return numbers.length ? `${lead}${numbers.map((n) => `[${n}]`).join('')}` : '';
  });
  return { text: out, sources: sources.map((s) => ({ ...s, cited: cited.has(s.n) })) };
}

/** Escapes `<` so node content can never close the data block it sits in. */
export const dataBlock = (value: unknown) => `<graph_data>\n${JSON.stringify(value).replace(/</g, '\\u003c')}\n</graph_data>`;
