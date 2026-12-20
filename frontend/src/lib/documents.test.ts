import { describe, expect, it } from "vitest";
import type { ProjectDoc } from "./api/types";
import { afterCreateHref, docStatus, failedCount, formatKb, MAX_UPLOAD_BYTES, splitDocs, validateUpload } from "./documents";

describe("validateUpload", () => {
  it.each(["spec.md", "Brief.MARKDOWN", "notes.txt", "data.csv", "x.json", "a.pdf", "b.docx"])("accepts %s", (name) => {
    expect(validateUpload({ name, size: 10 })).toBeNull();
  });
  it("rejects other types, empty files and files over 5 MB", () => {
    expect(validateUpload({ name: "run.exe", size: 10 })).toMatch(/accepted/);
    expect(validateUpload({ name: "md", size: 10 })).toMatch(/accepted/);
    expect(validateUpload({ name: "a.md", size: 0 })).toMatch(/empty/);
    expect(validateUpload({ name: "a.md", size: MAX_UPLOAD_BYTES })).toBeNull();
    expect(validateUpload({ name: "a.md", size: MAX_UPLOAD_BYTES + 1 })).toMatch(/5 MB/);
  });
});

describe("document labels", () => {
  it("status and size", () => {
    expect(docStatus({ status: "approved", version: 2 })).toBe("Approved v2");
    expect(docStatus({ status: "none", version: 0 })).toBe("Not written yet");
    expect(docStatus(undefined)).toBe("Not written yet");
    expect(formatKb(300)).toBe("< 1 KB");
    expect(formatKb(12_400)).toBe("12 KB");
  });
});

describe("splitDocs", () => {
  const doc = (id: number, kind: ProjectDoc["kind"]): ProjectDoc => ({ id, kind, title: `t${id}`, status: "approved", version: 1, chars: 1, updatedAt: "2026-01-01T00:00:00Z" });
  it("always lists the three foundation kinds, written or not, and keeps uploads in order", () => {
    const { foundation, uploads } = splitDocs([doc(1, "upload"), doc(2, "design"), doc(3, "upload")]);
    expect(foundation.map((f) => [f.kind, f.doc?.id])).toEqual([["business", undefined], ["authenticity", undefined], ["design", 2]]);
    expect(uploads.map((u) => u.id)).toEqual([1, 3]);
  });
});

describe("after the new-project form", () => {
  it("goes where it went before, or to the foundation page when an upload failed", () => {
    expect(afterCreateHref("p1", 0)).toBe("/projects/p1/settings");
    expect(afterCreateHref("p1", 2)).toBe("/projects/p1/foundation?failed=2");
  });
  it("reads ?failed= defensively", () => {
    expect(failedCount("3")).toBe(3);
    expect(failedCount(["2", "5"])).toBe(2);
    for (const bad of [undefined, "", "0", "-1", "1.5", "abc", "99999"]) expect(failedCount(bad)).toBe(0);
  });
});
