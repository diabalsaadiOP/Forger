import { draftFor, KIND_LABEL } from "./mock-foundation";
import type { FoundationKind, ForgerApi, MockupScreen, ProjectDoc } from "./types";

type DocsApi = Pick<ForgerApi, "listDocuments" | "getDocument" | "uploadDocument" | "deleteDocument">;

// Mirrors the backend limits the UI relies on (upload rules from the API contract).
const ALLOWED = /\.(md|markdown|txt|csv|json|pdf|docx)$/i;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_UPLOADS = 30;

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const DAY = 86_400_000;

// shortcut: documents live in memory per server process, a restart resets them; the real backend persists them
let nextId = 100;
const store = new Map<string, ProjectDoc[]>();
const seeded = (): ProjectDoc[] =>
  (["business", "authenticity", "design"] as const).map((kind, i) => ({
    id: i + 1,
    kind,
    title: `${KIND_LABEL[kind]} document`,
    status: "approved",
    version: 2,
    chars: draftFor(kind).content.length,
    updatedAt: ago((9 - i) * DAY),
    content: draftFor(kind).content,
    ...(kind === "design" ? { screens: draftFor(kind).screens, screenCount: draftFor(kind).screens?.length } : {}),
  }));
// The two seeded projects that already have a foundation; every other project (Forger, new ones) starts without documents.
const docsOf = (projectId: string): ProjectDoc[] => {
  let docs = store.get(projectId);
  if (!docs) store.set(projectId, (docs = projectId === "client-portal" || projectId === "billing" ? seeded() : []));
  return docs;
};
const bare = (doc: ProjectDoc): ProjectDoc => ({ ...doc, content: undefined, screens: undefined });

export const hasFoundation = (projectId: string) => docsOf(projectId).some((d) => d.kind !== "upload");

/** The approved document of a kind is replaced by a new version. */
export function saveFoundationDoc(projectId: string, kind: FoundationKind, title: string, content: string, screens?: MockupScreen[]): void {
  const docs = docsOf(projectId);
  const old = docs.find((d) => d.kind === kind);
  const doc: ProjectDoc = { id: old?.id ?? nextId++, kind, title, status: "approved", version: (old?.version ?? 0) + 1, chars: content.length, updatedAt: new Date().toISOString(), content, ...(screens?.length ? { screens, screenCount: screens.length } : {}) };
  if (old) docs[docs.indexOf(old)] = doc;
  else docs.unshift(doc);
}

/** A saved chat answer becomes an upload-like document of the project. */
export function addMockUpload(projectId: string, title: string, content: string): ProjectDoc {
  const doc: ProjectDoc = { id: nextId++, kind: "upload", title, status: "approved", version: 1, chars: content.length, updatedAt: new Date().toISOString(), content };
  docsOf(projectId).push(doc);
  return bare(doc);
}

export const removeMockDocs = (projectId: string) => void store.delete(projectId);

export const mockDocsApi: DocsApi = {
  async listDocuments(projectId) {
    return docsOf(projectId).map(bare);
  },
  async getDocument(projectId, docId) {
    const doc = docsOf(projectId).find((d) => d.id === docId);
    return doc ? structuredClone(doc) : null;
  },
  async uploadDocument(projectId, { name, contentBase64 }) {
    const docs = docsOf(projectId);
    if (!ALLOWED.test(name)) throw new Error("Only .md, .markdown, .txt, .csv, .json, .pdf and .docx files are accepted.");
    const bytes = Buffer.from(contentBase64, "base64");
    if (bytes.length > MAX_BYTES) throw new Error("A document is at most 5 MB.");
    if (docs.filter((d) => d.kind === "upload").length >= MAX_UPLOADS) throw new Error(`A project holds at most ${MAX_UPLOADS} uploaded documents.`);
    const content = bytes.toString("utf8");
    const doc: ProjectDoc = { id: nextId++, kind: "upload", title: name, status: "approved", version: 1, chars: content.length, updatedAt: new Date().toISOString(), content };
    docs.push(doc);
    return bare(doc);
  },
  async deleteDocument(projectId, docId) {
    const docs = docsOf(projectId);
    const i = docs.findIndex((d) => d.id === docId);
    if (i < 0) throw new Error("Document not found.");
    if (docs[i]!.kind !== "upload") throw new Error("A foundation document cannot be removed.");
    docs.splice(i, 1);
  },
};

/** The approved foundation documents of a mock project, for the new-run form. */
export const foundationDocuments = (projectId: string) => docsOf(projectId).filter((d) => d.kind !== "upload").map((d) => ({ kind: d.kind as FoundationKind, version: d.version }));
