import type { ReactNode } from "react";

/** Scrolls sideways on small screens. Pass <thead>/<tbody> as children; cells are styled here. */
export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table
        className={[
          "w-full min-w-[640px] border-collapse text-[13px]",
          "[&_th]:px-2.5 [&_th]:py-2.5 [&_th]:text-left [&_th]:font-medium [&_th]:text-muted",
          "[&_td]:px-2.5 [&_td]:py-3",
          "[&_tbody_tr]:border-t [&_tbody_tr]:border-divider",
          "[&_td:first-child]:pl-5 [&_th:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th:last-child]:pr-5",
        ].join(" ")}
      >
        {children}
      </table>
    </div>
  );
}
