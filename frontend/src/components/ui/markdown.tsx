import { createElement, type ReactNode } from "react";
import { Table } from "@/components/ui/table";
import { parseInline, parseMarkdown } from "@/lib/markdown";

function Inline({ text }: { text: string }) {
  return parseInline(text).map((n, i): ReactNode => {
    if (n.t === "code") return <code key={i} className="font-mono text-[12.5px] text-accenttext">{n.v}</code>;
    if (n.t === "strong") return <strong key={i} className="font-semibold text-text">{n.v}</strong>;
    if (n.t === "em") return <em key={i}>{n.v}</em>;
    return n.v;
  });
}

/**
 * Renders model- or user-written markdown as React elements (never as HTML, never as links).
 * `headingStart` is the heading level a top-level `#` becomes, so the document nests under the page's own headings.
 */
export function Markdown({ text, headingStart = 3 }: { text: string; headingStart?: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-3 break-words leading-[1.6] text-text2">
      {parseMarkdown(text).map((b, i) => {
        switch (b.t) {
          case "heading":
            return createElement(`h${Math.min(6, headingStart + b.level - 1)}`, { key: i, className: "m-0 mt-1 text-[15px] font-semibold text-text" }, <Inline text={b.text} />);
          case "paragraph":
            return (
              <p key={i} className="m-0">
                <Inline text={b.text} />
              </p>
            );
          case "list": {
            const List = b.ordered ? "ol" : "ul";
            return (
              <List key={i} className={`m-0 pl-[22px] ${b.ordered ? "list-decimal" : "list-disc"}`}>
                {b.items.map((item, j) => (
                  <li key={j}>
                    <Inline text={item} />
                  </li>
                ))}
              </List>
            );
          }
          case "table":
            return (
              <div key={i} className="rounded-md border border-border">
                <Table>
                  <thead>
                    <tr>{b.head.map((h, j) => <th key={j}><Inline text={h} /></th>)}</tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, j) => (
                      <tr key={j}>{row.map((c, k) => <td key={k}><Inline text={c} /></td>)}</tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            );
          case "quote":
            return (
              <blockquote key={i} className="m-0 border-l-2 border-border2 pl-3.5 text-text3">
                <Inline text={b.text} />
              </blockquote>
            );
          case "code":
            return (
              <pre key={i} className="m-0 overflow-x-auto rounded-md border border-border bg-bg2 p-3 font-mono text-xs">
                {b.text}
              </pre>
            );
          default:
            return <hr key={i} className="w-full border-0 border-t border-border" />;
        }
      })}
    </div>
  );
}
