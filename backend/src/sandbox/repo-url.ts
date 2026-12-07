import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SandboxError } from './sandbox.types.js';

export interface RepoTarget {
  url: string;
  /** null for a local repository (tests only). */
  host: string | null;
}

const BAD_SUFFIXES = ['.local', '.internal', '.localhost', '.lan', '.home', '.corp'];

/**
 * Turns the stored project value (`github.com/owner/repo`) or an https URL into a clone URL, or throws.
 * https only; a real hostname (no IP literal, no localhost/.local/.internal); no credentials, no port.
 * Local paths and `file://` are accepted only with `allowLocal` (tests): production never sets it.
 */
export function normalizeRepoUrl(raw: string, opts: { allowLocal?: boolean } = {}): RepoTarget {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 300 || /[\s\0]/.test(raw)) throw new SandboxError('Repository URL is not valid.');
  if (opts.allowLocal && (isAbsolute(raw) || raw.startsWith('file://'))) {
    return { url: raw.startsWith('file://') ? raw : pathToFileURL(raw).href, host: null };
  }
  let candidate = raw;
  if (!candidate.includes('://')) candidate = `https://${candidate}`;
  let u: URL;
  try {
    u = new URL(candidate);
  } catch {
    throw new SandboxError('Repository URL is not valid.');
  }
  if (u.protocol !== 'https:') throw new SandboxError('Repository URL must use https.');
  if (u.username || u.password) throw new SandboxError('Repository URL must not contain credentials.');
  if (u.port) throw new SandboxError('Repository URL must not set a port.');
  const host = u.hostname.toLowerCase();
  if (isIP(host) || host.startsWith('[') || host === 'localhost' || !host.includes('.') || BAD_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new SandboxError('Repository host is not allowed.');
  }
  if (u.search || u.hash || u.pathname.split('/').filter(Boolean).length < 2) throw new SandboxError('Repository URL must point at a repository.');
  let path = u.pathname.replace(/\/+$/, '');
  if (!path.endsWith('.git')) path += '.git';
  return { url: `https://${host}${path}`, host };
}

/** True for loopback, private, link-local, CGNAT and other non-public addresses. */
export function isPrivateAddress(addr: string): boolean {
  if (isIP(addr) === 4) {
    const [a, b] = addr.split('.').map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const v6 = addr.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80');
}

/** Refuses a hostname that resolves to a non-public address. */
// shortcut: checked before the clone, not pinned, so DNS rebinding between check and clone is possible; pin the resolved IP if the backend ever runs inside a private network.
export async function assertPublicHost(host: string): Promise<void> {
  let addrs: { address: string }[];
  try {
    addrs = await lookup(host, { all: true });
  } catch {
    throw new SandboxError('Repository host could not be resolved.');
  }
  if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address))) throw new SandboxError('Repository host is not allowed.');
}

const GITHUB_PART = /^[A-Za-z0-9_.-]+$/;

/**
 * The stored project value for a GitHub repository: `github.com/owner/repo`. Accepts that form, https URLs (also `www.`
 * and a `.git` suffix), and throws a SandboxError with a user-facing message otherwise. Reuses normalizeRepoUrl for the
 * generic checks (https, no credentials, no port, no IP literal, no query).
 */
export function parseGithubRepo(raw: string): string {
  const { url, host } = normalizeRepoUrl(raw);
  if (host !== 'github.com' && host !== 'www.github.com') throw new SandboxError('Only github.com repositories are supported.');
  const parts = new URL(url).pathname.split('/').filter(Boolean);
  if (parts.length !== 2) throw new SandboxError('Repository URL must be github.com/owner/repo.');
  const [owner, file] = parts as [string, string];
  const repo = file.slice(0, -'.git'.length); // normalizeRepoUrl always ends the path in .git
  if (!GITHUB_PART.test(owner) || !GITHUB_PART.test(repo) || /^\.+$/.test(owner) || /^\.+$/.test(repo)) throw new SandboxError('Owner and repository may use letters, digits, "-", "_" and ".".');
  return `github.com/${owner}/${repo}`;
}
