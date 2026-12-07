import { Injectable } from '@nestjs/common';
import type { ChatSource } from './chat-sources.js';
import type { ToolCall } from './chat.types.js';
import type { ReplyEvent, ReplyGenerator, ReplyInput } from './reply-generator.js';

// Ported from frontend/src/lib/chat-stream.ts.
export const cannedReply: { toolCalls: ToolCall[]; text: string; sources: ChatSource[]; legacySources: string[] } = {
  toolCalls: [
    { name: 'code_context', input: 'SessionService.create', result: 'src/auth/session.service.ts:42, 2 callers' },
    { name: 'graph_search', input: 'idle timeout session', result: 'HR app run 97, ADR-019' },
    { name: 'load_skill', input: 'nestjs-auth', result: 'loaded' },
  ],
  text: "Sessions expire after a fixed 8 hours, set in `SessionService.create`. There is no idle timeout: activity doesn't extend or end a session.\n\nOne accepted run in another project solved this. HR app, run 97, added a 30-minute idle timeout with a sliding refresh (decision ADR-019) [1]. Its guard and config would carry over with two changes.",
  // Structured, as the real generators produce them. `legacySources` is the old plain-string shape the seeded chat keeps.
  sources: [
    { n: 1, kind: 'decision', id: 'adr-019', title: 'ADR-019 idle timeout', summary: 'Sessions get a 30-minute sliding idle timeout.', projectId: 'hr-app', projectName: 'HR app', href: '/projects/hr-app/runs/97', cited: false },
    { n: 2, kind: 'project', id: 'hr-app', title: 'HR app', projectId: 'hr-app', projectName: 'HR app', href: '/projects/hr-app', cited: false },
  ],
  legacySources: ['src/auth/session.service.ts:42', 'HR app ADR-019'],
};

/** Split text into word-sized tokens that keep their trailing whitespace, so joining them restores the text. */
export function chunkText(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

/** Resolves after `ms`, or at once when the signal aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0 || signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

// shortcut: a canned reply that ignores the question; a real model call through the AI SDK and the agent factory comes in M2.
@Injectable()
export class CannedReplyGenerator implements ReplyGenerator {
  /** Delay between events in ms; tests set 0. */
  delayMs = 35;

  async *generate({ signal }: ReplyInput): AsyncGenerator<ReplyEvent> {
    for (const toolCall of cannedReply.toolCalls) {
      await pause(this.delayMs, signal);
      if (signal.aborted) return;
      yield { type: 'tool_call', toolCall };
    }
    for (const text of chunkText(cannedReply.text)) {
      await pause(this.delayMs, signal);
      if (signal.aborted) return;
      yield { type: 'token', text };
    }
    if (signal.aborted) return;
    yield { type: 'sources', sources: cannedReply.sources };
  }
}
