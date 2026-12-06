import type { ReactNode } from "react";

type Props = {
  as?: "div" | "section";
  padded?: boolean;
  className?: string;
  children: ReactNode;
  "aria-labelledby"?: string;
  "aria-label"?: string;
};

export function Panel({ as: Tag = "div", padded = true, className = "", children, ...aria }: Props) {
  return (
    <Tag className={`rounded-lg border border-border bg-panel ${padded ? "p-5" : "overflow-hidden"} ${className}`} {...aria}>
      {children}
    </Tag>
  );
}
