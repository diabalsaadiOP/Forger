export type ScopedRow = { name: string; projectId: string | null; enabled: boolean | null };

/**
 * Effective rows: a project row with the same name overrides the team row; a disabled row
 * (team or project) is dropped, and a disabled project row overrides nothing. Port of resolveOverrides.
 */
export function effective<T extends ScopedRow>(rows: T[]): T[] {
  const active = rows.filter((r) => r.enabled !== false);
  const overriding = new Set(active.filter((r) => r.projectId !== null).map((r) => r.name));
  return active.filter((r) => r.projectId !== null || !overriding.has(r.name));
}
