import type { Logger } from '@nestjs/common';
import type { Response } from 'express';

/** One Server-Sent Event frame. `data` is JSON on a single line, so it can never contain a frame break. */
export function sseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Opens the event stream and relays `events` as frames. Call it only after every 404/400/503 check has passed (those are plain JSON).
 * A client that goes away aborts the signal; a failure after the stream opened travels as an `error` event.
 */
export async function pipeEvents(
  res: Response,
  logger: Logger,
  events: (signal: AbortSignal) => AsyncIterable<{ event: string; data: unknown }>,
): Promise<void> {
  const abort = new AbortController();
  // 'close' fires when the socket goes away; after a normal end writableEnded is already true.
  res.on('close', () => {
    if (!res.writableEnded) abort.abort();
  });
  res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  try {
    for await (const e of events(abort.signal)) {
      if (abort.signal.aborted) break;
      res.write(sseFrame(e.event, e.data));
    }
  } catch (error) {
    if (!abort.signal.aborted && !res.writableEnded) {
      res.write(sseFrame('error', { message: 'The model could not answer. Try again.' }));
    }
    // The real cause stays server side; it never contains the key or the prompt.
    if (!abort.signal.aborted) logger.error(`Chat reply failed: ${error instanceof Error ? error.message : String(error)}`);
    if (!(error instanceof Error)) throw error;
  } finally {
    if (!res.writableEnded) res.end();
  }
}
