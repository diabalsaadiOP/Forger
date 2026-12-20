import Link from "next/link";
import type { ThreadSummary } from "@/lib/api/types";
import { NEW_THREAD } from "@/lib/chat-history";
import { timeAgo } from "@/lib/format";

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function List({ threads, selectedId, basePath, isNew }: { threads: ThreadSummary[]; selectedId?: string; basePath: string; isNew: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <Link href={`${basePath}?thread=${NEW_THREAD}`} aria-current={isNew ? "true" : undefined} className={`rounded-[7px] border px-2.5 py-[7px] text-center text-[13px] font-medium text-text ${isNew ? "border-accent bg-accent/8" : "border-border2"} ${focus}`}>
        {isNew && <span aria-hidden>● </span>}
        New chat
      </Link>
      {threads.length === 0 ? (
        <p className="m-0 px-1 py-2 text-[13px] text-muted">No earlier chats yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {threads.map((t) => {
            const open = t.id === selectedId;
            return (
              <li key={t.id}>
                <Link
                  href={`${basePath}?thread=${encodeURIComponent(t.id)}`}
                  aria-current={open ? "true" : undefined}
                  className={`flex flex-col gap-0.5 rounded-[7px] border px-2.5 py-2 ${open ? "border-accent bg-accent/8" : "border-transparent hover:bg-panel"} ${focus}`}
                >
                  <span className={`truncate text-[13px] ${open ? "font-semibold text-text" : "text-text2"}`}>
                    {open && <span aria-hidden>● </span>}
                    {t.title}
                  </span>
                  <span className="text-xs text-muted" suppressHydrationWarning>
                    {timeAgo(t.updatedAt)} · {t.messageCount} {t.messageCount === 1 ? "message" : "messages"}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Chat history: a column on wide screens, a collapsible list above the chat on narrow ones. */
export function ChatHistory(props: { threads: ThreadSummary[]; selectedId?: string; basePath: string; isNew: boolean }) {
  return (
    <>
      <aside aria-label="Chat history" className="hidden w-[250px] shrink-0 flex-col gap-3 border-r border-border bg-bg2 p-3.5 md:flex">
        <h2 className="m-0 text-xs font-semibold uppercase tracking-[0.06em] text-muted">History</h2>
        <List {...props} />
      </aside>
      <details className="border-b border-border bg-bg2 px-5 py-2.5 md:hidden">
        <summary className={`cursor-pointer text-[13px] font-medium ${focus}`}>History · {props.threads.length}</summary>
        <div className="pt-2.5">
          <List {...props} />
        </div>
      </details>
    </>
  );
}
