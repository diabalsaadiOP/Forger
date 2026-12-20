import type { FoundationKind, ProjectDoc } from "./api/types";

// Same rules as the backend (API contract); the backend stays the trust boundary, this answers before the round trip.
export const UPLOAD_EXTENSIONS = [".md", ".markdown", ".txt", ".csv", ".json", ".pdf", ".docx"];
export const UPLOAD_ACCEPT = UPLOAD_EXTENSIONS.join(",");
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** The reason a file cannot be uploaded, or null when it can. */
export function validateUpload(file: { name: string; size: number }): string | null {
  const name = file.name.toLowerCase();
  if (!UPLOAD_EXTENSIONS.some((ext) => name.endsWith(ext))) return `Only ${UPLOAD_EXTENSIONS.join(", ")} files are accepted.`;
  if (file.size === 0) return "The file is empty.";
  if (file.size > MAX_UPLOAD_BYTES) return "A file is at most 5 MB.";
  return null;
}

export const FOUNDATION_KINDS: { kind: FoundationKind; label: string }[] = [
  { kind: "business", label: "Business" },
  { kind: "authenticity", label: "Authenticity" },
  { kind: "design", label: "Design" },
];

/** "Approved v2" or "Not written yet". */
export const docStatus = (doc?: Pick<ProjectDoc, "status" | "version">) => (doc && doc.status === "approved" ? `Approved v${doc.version}` : "Not written yet");

/** Size from the character count: "< 1 KB", "12 KB". */
export const formatKb = (chars: number) => (chars < 1024 ? "< 1 KB" : `${Math.round(chars / 1024)} KB`);

/** One row per foundation kind (its document when written), then the uploads in the order given. */
export function splitDocs(docs: ProjectDoc[]) {
  return {
    foundation: FOUNDATION_KINDS.map((k) => ({ ...k, doc: docs.find((d) => d.kind === k.kind) })),
    research: docs.find((d) => d.kind === "research"),
    uploads: docs.filter((d) => d.kind === "upload"),
  };
}

/** Where the new-project form goes once the uploads are done: where it went before, or the foundation page when some failed. */
export const afterCreateHref = (projectId: string, failed: number) => (failed > 0 ? `/projects/${projectId}/foundation?failed=${failed}` : `/projects/${projectId}/settings`);

/** The `?failed=` query as a count: anything that is not a positive whole number is 0. */
export const failedCount = (raw: string | string[] | undefined) => {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(n) && n > 0 && n <= 1000 ? n : 0;
};
