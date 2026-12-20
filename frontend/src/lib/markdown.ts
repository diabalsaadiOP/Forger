// A small, safe markdown subset for model-written documents: headings, paragraphs, lists, tables, quotes, code, and inline code, bold, italic.
// Nothing here produces HTML or a URL: a link is shown as its text followed by the address in parentheses, never as an anchor.
export type Inline = { t: "text" | "code" | "strong" | "em"; v: string };
export type Block =
  | { t: "heading"; level: number; text: string }
  | { t: "paragraph"; text: string }
  | { t: "list"; ordered: boolean; items: string[] }
  | { t: "table"; head: string[]; rows: string[][] }
  | { t: "quote"; text: string }
  | { t: "code"; text: string }
  | { t: "hr" };

const TOKEN = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) out.push({ t: "text", v: text.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ t: "code", v: m[1] });
    else if (m[2] !== undefined) out.push({ t: "strong", v: m[2] });
    else if (m[3] !== undefined) out.push({ t: "em", v: m[3] });
    else out.push({ t: "text", v: `${m[4]} (${m[5]})` });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: "text", v: text.slice(last) });
  return out;
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^\s*([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

export function parseMarkdown(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  const starts = (i: number) => {
    const l = lines[i]!;
    return /^```/.test(l) || HEADING.test(l) || HR.test(l) || ITEM.test(l) || /^>/.test(l) || (l.includes("|") && TABLE_SEP.test(lines[i + 1] ?? ""));
  };
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
    } else if (/^```/.test(line)) {
      const body: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]!); i++) body.push(lines[i]!);
      i++; // closing fence (or the end of the text)
      blocks.push({ t: "code", text: body.join("\n") });
    } else if (HEADING.test(line)) {
      const m = HEADING.exec(line)!;
      blocks.push({ t: "heading", level: m[1]!.length, text: m[2]! });
      i++;
    } else if (HR.test(line)) {
      blocks.push({ t: "hr" });
      i++;
    } else if (line.includes("|") && TABLE_SEP.test(lines[i + 1] ?? "")) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes("|"); i++) rows.push(cells(lines[i]!));
      blocks.push({ t: "table", head, rows });
    } else if (ITEM.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      for (; i < lines.length && ITEM.test(lines[i]!); i++) items.push(ITEM.exec(lines[i]!)![2]!);
      blocks.push({ t: "list", ordered, items });
    } else if (/^>/.test(line)) {
      const body: string[] = [];
      for (; i < lines.length && /^>/.test(lines[i]!); i++) body.push(lines[i]!.replace(/^>\s?/, ""));
      blocks.push({ t: "quote", text: body.join(" ") });
    } else {
      const body: string[] = [];
      for (; i < lines.length && lines[i]!.trim() && (body.length === 0 || !starts(i)); i++) body.push(lines[i]!.trim());
      blocks.push({ t: "paragraph", text: body.join(" ") });
    }
  }
  return blocks;
}
