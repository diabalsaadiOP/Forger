import { classifyProviderError } from './provider-errors.js';

/**
 * How long a model call waits out a provider overload before the stage gives up. The SDK already retries three times in about
 * fifteen seconds; a Gemini spike can last minutes (one did, about six), so this layer waits longer, politely, and visibly.
 */
export interface RetryPolicy {
  /** The wait before retry 1, 2, 3, ... When the list runs out the call gives up. */
  scheduleMs: number[];
  /** Give up when the next wait would take the total past this. */
  maxTotalWaitMs: number;
}
export const DEFAULT_RETRY_POLICY: RetryPolicy = { scheduleMs: [10_000, 20_000, 40_000, 60_000, 90_000, 120_000, 120_000], maxTotalWaitMs: 10 * 60_000 };
/** Nest injection token: tests override it with tiny waits. */
export const PROVIDER_RETRY = Symbol('PROVIDER_RETRY');

/** Thrown when waiting did not help (`transient`) or cannot help (`quota`). `cause` is the provider's last error: log it, never show it. */
export class ProviderUnavailableError extends Error {
  constructor(
    readonly kind: 'transient' | 'quota',
    readonly waitedMs: number,
    readonly attempts: number,
    cause: unknown,
  ) {
    super(kind === 'quota' ? 'The model quota is exhausted.' : `The model stayed unavailable for ${Math.round(waitedMs / 1000)}s over ${attempts} attempts.`, { cause });
    this.name = 'ProviderUnavailableError';
  }
}

export interface WaitInfo {
  /** 1 for the first retry. */
  retry: number;
  waitMs: number;
  waitedMs: number;
  status?: number;
}
export interface RetryHooks {
  /** Aborting stops the wait at once and rethrows. */
  signal?: AbortSignal;
  /** Called before each wait: show the user why nothing is happening. Errors in it are ignored. */
  onWait?: (info: WaitInfo) => void | Promise<void>;
  /** Called once when a call succeeds after at least one wait. Errors in it are ignored. */
  onRecovered?: (info: { waitedMs: number; retries: number }) => void | Promise<void>;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const ignore = async (fn: () => void | Promise<void>) => {
  try {
    await fn();
  } catch {
    // bookkeeping must never break the retry
  }
};

/**
 * Runs `call`; when it fails because the provider is overloaded or unreachable, waits (the schedule, jittered, or longer when the
 * provider asked) and runs it again. Anything else is rethrown untouched. A spent quota throws ProviderUnavailableError('quota')
 * at once, and an exhausted schedule throws ProviderUnavailableError('transient').
 */
export async function withProviderRetry<T>(call: (attempt: number) => Promise<T>, policy: RetryPolicy = DEFAULT_RETRY_POLICY, hooks: RetryHooks = {}): Promise<T> {
  const sleep = hooks.sleep ?? abortableSleep;
  const random = hooks.random ?? Math.random;
  let waited = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await call(attempt);
      if (attempt > 0 && hooks.onRecovered) await ignore(() => hooks.onRecovered!({ waitedMs: waited, retries: attempt }));
      return result;
    } catch (error) {
      if (hooks.signal?.aborted) throw error;
      const info = classifyProviderError(error);
      if (info.kind === 'other') throw error;
      if (info.kind === 'quota') throw new ProviderUnavailableError('quota', waited, attempt + 1, error);
      const base = policy.scheduleMs[attempt];
      if (base === undefined) throw new ProviderUnavailableError('transient', waited, attempt + 1, error);
      const wait = Math.round(Math.max(base * (0.8 + random() * 0.4), info.retryAfterMs ?? 0)); // jitter spreads retries; never wait less than the provider asked
      if (waited + wait > policy.maxTotalWaitMs) throw new ProviderUnavailableError('transient', waited, attempt + 1, error);
      if (hooks.onWait) await ignore(() => hooks.onWait!({ retry: attempt + 1, waitMs: wait, waitedMs: waited, ...(info.status !== undefined ? { status: info.status } : {}) }));
      await sleep(wait, hooks.signal);
      waited += wait;
    }
  }
}
