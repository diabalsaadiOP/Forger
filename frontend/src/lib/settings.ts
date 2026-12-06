import type { SettingItem, SettingsTab } from "./api/types";

export const SETTINGS_TABS: { key: SettingsTab; label: string; detailLabel: string; noun: string; itemLabel: string }[] = [
  { key: "skills", label: "Skills", detailLabel: "Pinned to", noun: "Skills", itemLabel: "Skill" },
  { key: "mcp", label: "MCP servers", detailLabel: "Transport", noun: "MCP servers", itemLabel: "MCP server" },
  { key: "personas", label: "Personas", detailLabel: "Voice", noun: "Personas", itemLabel: "Persona" },
  { key: "roles", label: "Role presets", detailLabel: "Default model", noun: "Role presets", itemLabel: "Role" },
  { key: "models", label: "Models and keys", detailLabel: "Models", noun: "Providers", itemLabel: "Provider" },
];

export const parseTab = (value: string | string[] | undefined): SettingsTab =>
  SETTINGS_TABS.find((t) => t.key === value)?.key ?? "skills";

const MAX_URL = 300;

export type GitUrlResult = { ok: true; url: string; name: string } | { ok: false; error: string };

/** Validates a skill repository URL. Server-side: the client form is only a convenience. */
export function parseGitUrl(input: string): GitUrlResult {
  const value = input.trim();
  if (!value) return { ok: false, error: "Enter the Git URL of a skill repository." };
  if (value.length > MAX_URL) return { ok: false, error: `Keep the URL under ${MAX_URL} characters.` };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: "That is not a valid URL. Use the form https://github.com/owner/repo." };
  }
  if (url.protocol !== "https:") return { ok: false, error: "Only https:// URLs are allowed." };
  if (url.username || url.password) return { ok: false, error: "Remove credentials from the URL; deploy tokens are set elsewhere." };
  const name = url.pathname.replace(/\/+$/, "").split("/").pop()?.replace(/\.git$/, "") ?? "";
  if (!name || !/^[\w.-]+$/.test(name)) return { ok: false, error: "The URL must point at a repository, for example https://github.com/owner/repo." };
  return { ok: true, url: `${url.origin}${url.pathname}`.replace(/\/+$/, ""), name };
}

export type ResolvedItem = SettingItem & { overriddenBy?: boolean };

/** A project row with the same name overrides a team row; a disabled project row overrides nothing. */
export function resolveOverrides(items: SettingItem[]): ResolvedItem[] {
  const active = new Set(items.filter((i) => i.scope === "project" && i.enabled !== false).map((i) => i.name));
  return items.map((i) => (i.scope === "team" && active.has(i.name) ? { ...i, overriddenBy: true } : i));
}
