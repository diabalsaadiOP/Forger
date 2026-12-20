import type { ChatMessage } from "./api/types";

/** "Save to a project" is offered on a finished assistant answer that has sources; nothing is saved without the click. */
export function canSaveToProject(message: Pick<ChatMessage, "id" | "role" | "sources"> & { failed?: string }, streaming: boolean): boolean {
  return message.role === "assistant" && !streaming && !message.failed && !!message.id && Array.isArray(message.sources) && message.sources.length > 0;
}

/** The project preselected in the save control: the chat's own project, else the scoped one if it exists in the list. */
export function defaultSaveProject(projects: { id: string }[], preferred?: string): string {
  return projects.find((p) => p.id === preferred)?.id ?? projects[0]?.id ?? "";
}

/** The pieces of the save request, or null when something is missing (the save button stays off). */
export function saveRequest(messageId: string, projectId: string): { messageId: string; projectId: string } | null {
  return messageId && projectId ? { messageId, projectId } : null;
}
