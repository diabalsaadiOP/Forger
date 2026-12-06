// Port of parseGitUrl in frontend/src/lib/settings.ts, plus host hardening: the backend will later clone these URLs.
// shortcut: host checks are textual; the real defence (resolve DNS, block private ranges) belongs where the clone happens.
const MAX_URL = 300;

export type GitUrlResult = { ok: true; url: string; name: string } | { ok: false; error: string };

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

function blockedHost(rawHost: string): boolean {
  const host = rawHost.replace(/\.+$/, '').toLowerCase();
  return (
    host.startsWith('[') || // IPv6 literal (the WHATWG URL parser keeps the brackets)
    IPV4.test(host) || // the parser already normalises 0x7f.1 and 2130706433 to dotted form
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    !host.includes('.') // single-label names resolve inside private networks
  );
}

/** Validates a skill repository URL. Server-side: the client form is only a convenience. */
export function parseGitUrl(input: string): GitUrlResult {
  const value = input.trim();
  if (!value) return { ok: false, error: 'Enter the Git URL of a skill repository.' };
  if (value.length > MAX_URL) return { ok: false, error: `Keep the URL under ${MAX_URL} characters.` };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: 'That is not a valid URL. Use the form https://github.com/owner/repo.' };
  }
  if (url.protocol !== 'https:') return { ok: false, error: 'Only https:// URLs are allowed.' };
  if (url.username || url.password) return { ok: false, error: 'Remove credentials from the URL; deploy tokens are set elsewhere.' };
  if (blockedHost(url.hostname)) return { ok: false, error: 'Use a public hostname such as github.com, not an IP address or an internal host.' };
  const name = url.pathname.replace(/\/+$/, '').split('/').pop()?.replace(/\.git$/, '') ?? '';
  if (!name || !/^[\w.-]+$/.test(name)) return { ok: false, error: 'The URL must point at a repository, for example https://github.com/owner/repo.' };
  return { ok: true, url: `${url.origin}${url.pathname}`.replace(/\/+$/, ''), name };
}
