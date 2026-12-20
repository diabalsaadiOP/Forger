"use client";

import { ConfirmRemove } from "@/components/ui/confirm-remove";
import { deleteDocumentAction } from "./actions";

export function RemoveButton({ projectId, docId, title }: { projectId: string; docId: number; title: string }) {
  return <ConfirmRemove title={title} remove={() => deleteDocumentAction(projectId, docId)} />;
}
