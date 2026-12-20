import Link from "next/link";
import { Fragment } from "react";
import { RichText } from "@/components/ui/rich-text";
import { KIND_ICON, KIND_LABEL, normalizeSources, parseCitations, type SourceView } from "@/lib/chat-sources";

const chip = "inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-sm border px-2 py-[3px] text-xs";
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function Chip({ s }: { s: SourceView }) {
  const inner = (
    <>
      <span aria-hidden>{KIND_ICON[s.kind]}</span>
      <span className="font-medium">{KIND_LABEL[s.kind]}</span>
      <span className="break-words text-text2">{s.title}</span>
      {s.projectName && <span className="text-muted">· {s.projectName}</span>}
      {!s.cited && <span className="rounded-sm bg-active px-1.5 text-[11px] text-text3">consulted</span>}
    </>
  );
  const border = s.cited ? "border-border2 text-text3" : "border-dashed border-border2 text-muted";
  // A web source shows its address as text and links to it only when it is a validated http(s) URL (see safeWebUrl); an external tab, no referrer.
  if (s.kind === "web") {
    return (
      <span title={s.summary} className={`${chip} ${border}`}>
        {inner}
        {s.url &&
          (
            <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className={`break-all text-accenttext underline-offset-2 hover:underline ${focus}`}>
              {s.url}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          )}
      </span>
    );
  }
  // Only a server-computed internal path (checked again by normalizeSources) becomes a link; anything else is plain text.
  return s.href ? (
    <Link href={s.href} title={s.summary} className={`${chip} ${border} hover:border-accent ${focus}`}>
      {inner}
    </Link>
  ) : (
    <span title={s.summary} className={`${chip} ${border}`}>
      {inner}
    </span>
  );
}

/** The labelled list of sources under an assistant message. `scope` keeps the anchor ids of different messages apart. */
export function Sources({ sources, scope }: { sources: unknown; scope: string }) {
  const list = normalizeSources(sources);
  if (list.length === 0) return null;
  return (
    <ul aria-label="Sources" className="m-0 flex list-none flex-wrap gap-2 p-0">
      {list.map((s) => (
        <li key={s.key} id={s.n ? `src-${scope}-${s.n}` : undefined} className="min-w-0 scroll-mt-24 rounded-sm target:outline-2 target:outline-accent">
          {s.n && <span className="sr-only">Source {s.n}: </span>}
          <Chip s={s} />
        </li>
      ))}
    </ul>
  );
}

/** One paragraph of an answer: `code` spans, and `[n]` markers of sources that exist shown as small superscript links to that source. */
export function CitedText({ text, sources, scope }: { text: string; sources: unknown; scope: string }) {
  const numbers = normalizeSources(sources).flatMap((s) => (s.n ? [s.n] : []));
  return parseCitations(text, numbers).map((seg, i) =>
    seg.type === "cite" ? (
      <sup key={i} className="mx-px text-[0.7em] leading-none">
        <a href={`#src-${scope}-${seg.n}`} aria-label={`Source ${seg.n}`} className={`rounded-sm px-0.5 font-medium text-accenttext ${focus}`}>
          {seg.n}
        </a>
      </sup>
    ) : (
      <Fragment key={i}>
        <RichText text={seg.text} codeClass="text-accenttext" />
      </Fragment>
    ),
  );
}
