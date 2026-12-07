import { APICallError, RetryError } from 'ai';

/**
 * What a failed model call means for the caller.
 * - `transient`: the provider is overloaded or unreachable (503, a timeout, a dropped connection, a per-minute rate limit): waiting helps.
 * - `quota`: the quota is used up or this key has none for the model (a 429 with no "retry in N seconds"): waiting does not help.
 * - `other`: our request was wrong or the answer was unusable: retrying the same call will not change it.
 */
export type ProviderErrorKind = 'transient' | 'quota' | 'other';
export interface ProviderErrorInfo {
  kind: ProviderErrorKind;
  status?: number;
  /** The wait the provider asked for, capped. */
  retryAfterMs?: number;
}

const MAX_HINT_MS = 5 * 60_000;
const TRANSIENT_STATUS = new Set([408, 500, 502, 503, 504, 529]);
const NETWORK = /ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|EPIPE|UND_ERR|socket hang up|fetch failed|network error/i;

/** The SDK wraps the last error of its own retries in a RetryError. */
const unwrap = (e: unknown): unknown => (RetryError.isInstance(e) && e.lastError ? e.lastError : e);

/** Google puts "retry in 37s" in error.details as a RetryInfo entry. */
function retryDelayFrom(body: unknown): number | undefined {
  try {
    const parsed = typeof body === 'string' ? JSON.parse(body) : body;
    const details = (parsed as { error?: { details?: unknown } } | null)?.error?.details;
    if (!Array.isArray(details)) return undefined;
    for (const d of details as { '@type'?: unknown; retryDelay?: unknown }[]) {
      if (typeof d?.['@type'] === 'string' && d['@type'].endsWith('RetryInfo') && typeof d.retryDelay === 'string') {
        const m = /^(\d+(?:\.\d+)?)s$/.exec(d.retryDelay);
        if (m) return Math.min(Math.ceil(Number(m[1]) * 1000), MAX_HINT_MS);
      }
    }
  } catch {
    // not JSON: no hint
  }
  return undefined;
}

export function classifyProviderError(raw: unknown): ProviderErrorInfo {
  const error = unwrap(raw);
  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    if (status === 429) {
      const hint = retryDelayFrom(error.responseBody);
      return hint !== undefined ? { kind: 'transient', status, retryAfterMs: hint } : { kind: 'quota', status };
    }
    if (status !== undefined && TRANSIENT_STATUS.has(status)) return { kind: 'transient', status };
    if (status === undefined && error.isRetryable) return { kind: 'transient' }; // the request never got an answer
    return { kind: 'other', ...(status !== undefined ? { status } : {}) };
  }
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return { kind: 'transient' }; // our own per-call timeout (a caller abort is AbortError and is checked by the caller)
    const code = (error as { cause?: { code?: unknown } }).cause?.code;
    if (NETWORK.test(error.message) || (typeof code === 'string' && NETWORK.test(code))) return { kind: 'transient' };
  }
  return { kind: 'other' };
}
