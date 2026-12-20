import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown } from "./markdown";

describe("parseMarkdown", () => {
  it("reads headings, paragraphs, lists, tables, quotes, code and rules", () => {
    const blocks = parseMarkdown("# Title\nintro line\nsecond line\n\n- a\n- b\n\n1. one\n2. two\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n> quoted\n\n```\ncode `here`\n```\n\n---");
    expect(blocks).toEqual([
      { t: "heading", level: 1, text: "Title" },
      { t: "paragraph", text: "intro line second line" },
      { t: "list", ordered: false, items: ["a", "b"] },
      { t: "list", ordered: true, items: ["one", "two"] },
      { t: "table", head: ["A", "B"], rows: [["1", "2"]] },
      { t: "quote", text: "quoted" },
      { t: "code", text: "code `here`" },
      { t: "hr" },
    ]);
  });
  it("does not run away on an unclosed fence or odd input", () => {
    expect(parseMarkdown("```\nnever closed")).toEqual([{ t: "code", text: "never closed" }]);
    expect(parseMarkdown("")).toEqual([]);
    expect(parseMarkdown("a | b\nno separator")).toEqual([{ t: "paragraph", text: "a | b no separator" }]);
  });
});

describe("parseInline", () => {
  it("marks code, bold and italic", () => {
    expect(parseInline("a `b` **c** *d*")).toEqual([
      { t: "text", v: "a " },
      { t: "code", v: "b" },
      { t: "text", v: " " },
      { t: "strong", v: "c" },
      { t: "text", v: " " },
      { t: "em", v: "d" },
    ]);
  });
  it("never makes a link: the address is plain text, and html stays text", () => {
    expect(parseInline("[x](javascript:alert(1))")).toEqual([{ t: "text", v: "x (javascript:alert(1)" }, { t: "text", v: ")" }]);
    expect(parseInline("<img src=x onerror=alert(1)>")).toEqual([{ t: "text", v: "<img src=x onerror=alert(1)>" }]);
  });
});
