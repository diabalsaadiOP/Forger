export type SseFrame = { event: string; data: string };

/** Incremental Server-Sent Events parser: feed it decoded text in any chunking, get the complete frames back. */
export class SseParser {
  private buffer = "";

  push(chunk: string): SseFrame[] {
    this.buffer += chunk;
    const frames: SseFrame[] = [];
    // Normalize CRLF and CR; a lone trailing CR may belong to a CRLF split across chunks, so keep it buffered.
    const text = this.buffer.replace(/\r\n/g, "\n").replace(/\r(?!$)/g, "\n");
    const parts = text.split("\n\n");
    this.buffer = parts.pop() ?? "";
    for (const part of parts) {
      let event = "message";
      const data: string[] = [];
      for (const line of part.split("\n")) {
        if (line.startsWith(":")) continue; // comment / keep-alive
        const i = line.indexOf(":");
        const field = i === -1 ? line : line.slice(0, i);
        const value = i === -1 ? "" : line.slice(i + 1).replace(/^ /, "");
        if (field === "event") event = value;
        else if (field === "data") data.push(value);
      }
      if (data.length > 0) frames.push({ event, data: data.join("\n") });
    }
    return frames;
  }
}
