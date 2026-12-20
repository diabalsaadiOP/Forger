"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/lib/api";
import { validateUpload } from "@/lib/documents";

export type UploadResult = { name: string; error?: string };

/** One file per call, so each file has its own result and stays within the Server Action body limit (next.config.ts). */
export async function uploadDocumentAction(projectId: string, formData: FormData): Promise<UploadResult> {
  const file = formData.get("file");
  if (!(file instanceof File)) return { name: "(no file)", error: "No file was sent." };
  const invalid = validateUpload(file); // the client checked too; this is the boundary
  if (invalid) return { name: file.name, error: invalid };
  try {
    const contentBase64 = Buffer.from(await file.arrayBuffer()).toString("base64");
    await api.uploadDocument(projectId, { name: file.name, contentBase64 });
  } catch (e) {
    return { name: file.name, error: e instanceof Error ? e.message : "The upload failed. Try again." };
  }
  revalidatePath(`/projects/${projectId}/foundation`);
  return { name: file.name };
}

/** Returns the error instead of throwing: a thrown error in a client transition would replace the whole page. */
export async function deleteDocumentAction(projectId: string, docId: number): Promise<{ error?: string }> {
  try {
    await api.deleteDocument(projectId, docId);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not remove the document." };
  }
  revalidatePath(`/projects/${projectId}/foundation`);
  return {};
}
