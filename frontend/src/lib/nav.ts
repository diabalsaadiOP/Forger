/** Which sidebar item a path belongs to. Pure, so the rules are tested. */

/** Chat (the workspace chat) is only `/chat`; a project's chat at /projects/:id/chat is part of Projects. */
export function chatActive(pathname: string) {
  return pathname === "/chat" || pathname.startsWith("/chat/");
}

/** Projects: every project page, including a project's chat, except its Settings, Usage and Foundation, which have their own entries. */
export function projectsActive(pathname: string) {
  return pathname.startsWith("/projects") && !/\/projects\/[^/]+\/(settings|usage|foundation)(\/|$)/.test(pathname);
}

/** Settings of the project being viewed (or of the first project when none is). */
export function settingsActive(pathname: string, href: string) {
  return pathname.startsWith(href);
}

/** Usage of the project being viewed (or of the first project when none is). */
export function usageActive(pathname: string, href: string) {
  return pathname.startsWith(href);
}

/** Foundation (documents and uploads) of the project being viewed (or of the first project when none is). */
export function foundationActive(pathname: string, href: string) {
  return pathname.startsWith(href);
}
