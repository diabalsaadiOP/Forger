import { diffLineKind } from "@/lib/live-edit";

const tone = { add: "bg-good/10 text-good", del: "bg-bad/10 text-bad", hunk: "text-info", meta: "text-muted", ctx: "text-text3" };

/** One file's diff. The sign at the start of each line says what changed; the tint only backs it up. */
export function DiffView({ diff }: { diff: string }) {
  return (
    <pre className="m-0 max-h-72 overflow-auto rounded-md border border-border bg-bg2 py-1.5 font-mono text-[12px] leading-[1.55]">
      {diff.split("\n").map((line, i) => (
        <span key={i} className={`block whitespace-pre px-2.5 ${tone[diffLineKind(line)]}`}>
          {line || " "}
        </span>
      ))}
    </pre>
  );
}
