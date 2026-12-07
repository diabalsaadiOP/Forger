// Same rules as the backend (backend/src/projects/repo-token.schema.ts). The backend stays the trust boundary.
// Error messages are fixed text: they never echo the token.
export type RepoTokenResult = { ok: true; token: string } | { ok: false; error: string };

export function parseRepoToken(raw: string): RepoTokenResult {
  const token = raw.trim();
  if (!token) return { ok: false, error: "Enter a token." };
  if (token.length > 255) return { ok: false, error: "A token is at most 255 characters." };
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return { ok: false, error: 'A token has only letters, digits, "_" and "-".' };
  return { ok: true, token };
}
