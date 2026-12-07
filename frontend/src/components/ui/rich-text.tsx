import { Fragment } from "react";

/** Renders `backtick` spans as inline code; a lone backtick without a closing one stays plain text. */
export function RichText({ text, codeClass = "" }: { text: string; codeClass?: string }) {
  return text.split(/(`[^`]+`)/).map((part, i) =>
    part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
      <code key={i} className={`font-mono text-[12.5px] ${codeClass}`}>
        {part.slice(1, -1)}
      </code>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}
