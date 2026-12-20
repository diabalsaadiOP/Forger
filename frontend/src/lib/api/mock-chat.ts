import { cannedReply, legacyReply, workspaceReply } from "../chat-stream";
import type { ChatMessage, ThreadSummary } from "./types";

// Sample chat history for both scopes (the workspace chat and each project's chat), newest first.
// shortcut: threads live in memory per server process, a restart resets them; recordMockTurn is how a mock reply gets saved (the real backend saves it itself)
export type MockThread = { id: string; title: string; updatedAt: string; messages: ChatMessage[] };

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const q = (id: string, text: string): ChatMessage => ({ id: `seed-${id}`, role: "user", text }); // seeded ids never collide with the ids the page gives new messages
const a = (id: string, text: string, speaker: string): ChatMessage => ({ id: `seed-${id}`, role: "assistant", text, speaker });
const pair = (n: string, question: string, answer: string, speaker: string): ChatMessage[] => [q(`u${n}`, question), a(`a${n}`, answer, speaker)];

const ARCH = "Architect · Claude Sonnet";
const WS = "Workspace · Gemini 3.5 Flash-Lite";

const seed = (): Map<string, MockThread[]> =>
  new Map([
    [
      "",
      [
        { id: "w3", title: "Did any project already decide on session idle timeouts?", updatedAt: ago(40 * MIN), messages: [q("u1", "Did any project already decide on session idle timeouts?"), { id: "seed-a1", role: "assistant", speaker: WS, ...workspaceReply }] },
        { id: "w2", title: "Which projects are running right now?", updatedAt: ago(6 * 60 * MIN), messages: pair("2", "Which projects are running right now?", "Billing service is running QA on run 141. Client portal waits for your approval on run 142. Forger is idle.", WS) },
        { id: "w1", title: "What did the latest runs change?", updatedAt: ago(2 * DAY), messages: pair("3", "What did the latest runs change?", "Run 139 added CSV export to Billing service (5 files). Run 142 proposes Google SSO for Client portal.", WS) },
      ],
    ],
    [
      "client-portal",
      [
        { id: "c4", title: "How is session expiry handled?", updatedAt: ago(30 * MIN), messages: [q("u1", "How is session expiry handled today, and did any other project solve idle timeouts already?"), { id: "seed-a1", role: "assistant", speaker: ARCH, ...legacyReply }] },
        { id: "c3", title: "Where are login errors translated?", updatedAt: ago(5 * 60 * MIN), messages: pair("2", "Where are login errors translated?", "In `auth/login.errors.ts`: each error code maps to a message key, and the web app resolves the key per locale.", ARCH) },
        { id: "c2", title: "Can the portal reuse the HR app UI kit?", updatedAt: ago(DAY + 2 * 60 * MIN), messages: pair("3", "Can the portal reuse the HR app UI kit?", "Yes. Both use the Portal UI kit; the HR app only adds a data-table wrapper that you could copy.", ARCH) },
        { id: "c1", title: "Plan the audit log", updatedAt: ago(4 * DAY), messages: pair("4", "Plan the audit log", "Start with an append-only `audit_events` table and one service that every write path calls.", ARCH) },
      ],
    ],
    [
      "billing",
      [
        { id: "b3", title: "Why do webhook retries stop after five attempts?", updatedAt: ago(3 * 60 * MIN), messages: pair("1", "Why do webhook retries stop after five attempts?", "Run 141 caps attempts at five with 1, 5 and 30 minute backoff so a dead endpoint does not queue forever.", ARCH) },
        { id: "b2", title: "How are invoices numbered?", updatedAt: ago(DAY), messages: pair("2", "How are invoices numbered?", "Sequentially per organization from a database sequence in `invoices.service.ts`.", ARCH) },
        { id: "b1", title: "CSV export limits", updatedAt: ago(3 * DAY), messages: pair("3", "CSV export limits", "Exports stream row by row, so there is no row limit; ADR-044 records the decision.", ARCH) },
      ],
    ],
  ]);

let store = seed();
let counter = 1000;
const threadsOf = (projectId: string | null) => {
  const key = projectId ?? "";
  let list = store.get(key);
  if (!list) store.set(key, (list = []));
  return list;
};
const summary = (t: MockThread, projectId: string | null): ThreadSummary => ({ id: t.id, title: t.title, updatedAt: t.updatedAt, messageCount: t.messages.length, projectId });

export const listMockThreads = (projectId: string | null): ThreadSummary[] =>
  [...threadsOf(projectId)].sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)).map((t) => summary(t, projectId));
export const latestMockThread = (projectId: string | null): MockThread | undefined => {
  const first = listMockThreads(projectId)[0];
  return first && structuredClone(threadsOf(projectId).find((t) => t.id === first.id));
};
export const findMockThread = (projectId: string | null, id: string): MockThread | undefined => {
  const t = threadsOf(projectId).find((x) => x.id === id);
  return t && structuredClone(t);
};
export const resetMockChats = () => void (store = seed());

/**
 * Saves one question and its reply, as the real backend does when a reply completes.
 * `target`: "new" starts a conversation, an id continues it, undefined continues the latest (or starts the first).
 */
export function recordMockTurn(projectId: string | null, target: string | undefined, question: string, answer: string): void {
  const list = threadsOf(projectId);
  let thread = target && target !== "new" ? list.find((t) => t.id === target) : target === "new" ? undefined : list.find((t) => t.id === listMockThreads(projectId)[0]?.id);
  if (!thread) {
    thread = { id: `n${++counter}`, title: question.slice(0, 80), updatedAt: "", messages: [] };
    list.push(thread);
  }
  const n = ++counter;
  thread.messages.push(q(`u${n}`, question), { id: `a${n}`, role: "assistant", text: answer, speaker: projectId ? ARCH : WS, toolCalls: (projectId ? cannedReply : workspaceReply).toolCalls });
  thread.updatedAt = new Date().toISOString();
}

/** The title a saved answer gets: its question when the message is in the history, else a generic one (a reply still streaming in the mock is not saved yet). */
export function savedAnswerTitle(messageId: string): string {
  for (const list of store.values())
    for (const t of list) {
      const i = t.messages.findIndex((m) => m.id === messageId);
      if (i > 0) return (t.messages[i - 1]?.text ?? "Chat answer").slice(0, 80);
    }
  return "Chat answer";
}
