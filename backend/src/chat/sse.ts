/** One Server-Sent Event frame. `data` is JSON on a single line, so it can never contain a frame break. */
export function sseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
