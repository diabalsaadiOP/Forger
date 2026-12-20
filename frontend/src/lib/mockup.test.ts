import { describe, expect, it } from "vitest";
import { MOCKUP_CSP, mockupDocument, screenCountLabel, screenWidthStyle } from "./mockup";

const meta = `<meta http-equiv="Content-Security-Policy" content="${MOCKUP_CSP}">`;

describe("mockupDocument", () => {
  it("puts the policy first in an existing head", () => {
    const out = mockupDocument("<!doctype html><html><head><title>x</title></head><body>hi</body></html>");
    expect(out).toContain(`<head>${meta}<title>x</title>`);
    expect(out.startsWith("<!doctype html>")).toBe(true);
  });
  it("keeps head attributes and matches case-insensitively", () => {
    expect(mockupDocument('<HTML><HEAD lang="en"><style>a{}</style></HEAD></HTML>')).toContain(`<HEAD lang="en">${meta}<style>`);
  });
  it("adds a head when the document has none", () => {
    expect(mockupDocument("<html><body>x</body></html>")).toBe(`<html><head>${meta}</head><body>x</body></html>`);
  });
  it("wraps a fragment", () => {
    expect(mockupDocument("<p>x</p>")).toBe(`<!doctype html><html><head>${meta}</head><body><p>x</p></body></html>`);
  });
  it("drops base tags and forbids everything but inline styles and data images", () => {
    expect(mockupDocument('<head><base href="https://evil.example/"></head>')).not.toMatch(/<base/i);
    expect(MOCKUP_CSP).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:");
  });
});

describe("screen helpers", () => {
  it("width and count labels", () => {
    expect(screenWidthStyle("desktop")).toBe("100%");
    expect(screenWidthStyle("phone")).toBe("390px");
    expect(screenCountLabel(3)).toBe("3 screens");
    expect(screenCountLabel(1)).toBe("1 screen");
    expect(screenCountLabel(0)).toBe("");
    expect(screenCountLabel(undefined)).toBe("");
  });
});
