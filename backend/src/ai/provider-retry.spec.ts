import { APICallError } from 'ai';
import { abortableSleep, DEFAULT_RETRY_POLICY, ProviderUnavailableError, withProviderRetry, type RetryPolicy } from './provider-retry.js';

const api = (statusCode: number, responseBody?: string) => new APICallError({ message: 'x', url: 'https://example/v1', requestBodyValues: {}, statusCode, isRetryable: false, responseBody });
const overloaded = () => api(503);
const policy: RetryPolicy = { scheduleMs: [1000, 2000, 4000], maxTotalWaitMs: 60_000 };
const fixed = (v: number) => () => v; // jitter 0.8 + v*0.4: v=0.5 -> x1.0
const fakeSleep = () => { const waits: number[] = []; return { waits, sleep: async (ms: number) => void waits.push(ms) }; };
/** A call that fails with `errs` in order, then succeeds. */
const flaky = (errs: unknown[]) => {
  const fn = Object.assign(async () => { if (fn.calls < errs.length) throw errs[fn.calls++]; return 'ok'; }, { calls: 0 });
  return fn;
};

describe('withProviderRetry', () => {
  it('returns at once when the first call works, and waits for nothing', async () => {
    const s = fakeSleep();
    expect(await withProviderRetry(async () => 'fine', policy, { sleep: s.sleep })).toBe('fine');
    expect(s.waits).toEqual([]);
  });

  it('waits out an overload: 503, 503, then success, with the scheduled waits', async () => {
    const s = fakeSleep(); const infos: unknown[] = []; let recovered: unknown;
    const r = await withProviderRetry(flaky([overloaded(), overloaded()]), policy, { sleep: s.sleep, random: fixed(0.5), onWait: (i) => void infos.push(i), onRecovered: (i) => void (recovered = i) });
    expect(r).toBe('ok');
    expect(s.waits).toEqual([1000, 2000]);
    expect(infos).toEqual([{ retry: 1, waitMs: 1000, waitedMs: 0, status: 503 }, { retry: 2, waitMs: 2000, waitedMs: 1000, status: 503 }]);
    expect(recovered).toEqual({ waitedMs: 3000, retries: 2 });
  });

  it('jitter keeps each wait within 20 percent of the schedule', async () => {
    for (const [rnd, expected] of [[0, 800], [0.5, 1000], [1, 1200]] as const) {
      const s = fakeSleep();
      await withProviderRetry(flaky([overloaded()]), policy, { sleep: s.sleep, random: fixed(rnd) });
      expect(s.waits).toEqual([expected]);
    }
  });

  it('a provider-requested wait longer than the schedule wins, a shorter one does not shorten it', async () => {
    const hint = (s: string) => api(429, JSON.stringify({ error: { details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: s }] } }));
    const a = fakeSleep(); await withProviderRetry(flaky([hint('30s')]), policy, { sleep: a.sleep, random: fixed(0.5) }); expect(a.waits).toEqual([30_000]);
    const b = fakeSleep(); await withProviderRetry(flaky([hint('0.1s')]), policy, { sleep: b.sleep, random: fixed(0.5) }); expect(b.waits).toEqual([1000]);
  });

  it('gives up with a transient ProviderUnavailableError when the schedule runs out, carrying the last provider error', async () => {
    const s = fakeSleep(); const call = flaky(Array(10).fill(0).map(() => overloaded()));
    const err = await withProviderRetry(call, policy, { sleep: s.sleep, random: fixed(0.5) }).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderUnavailableError);
    expect(err).toMatchObject({ kind: 'transient', waitedMs: 7000, attempts: 4 });
    expect((err as Error).cause).toBeInstanceOf(APICallError);
    expect(call.calls).toBe(4);
    expect(s.waits).toEqual([1000, 2000, 4000]);
  });

  it('gives up before a wait that would pass the total budget', async () => {
    const s = fakeSleep();
    const err = await withProviderRetry(flaky([overloaded(), overloaded()]), { scheduleMs: [1000, 60_000], maxTotalWaitMs: 5000 }, { sleep: s.sleep, random: fixed(0.5) }).catch((e) => e);
    expect(err).toMatchObject({ kind: 'transient' });
    expect(s.waits).toEqual([1000]); // the 60 s wait never started
  });

  it('an exhausted quota fails at once, without waiting', async () => {
    const s = fakeSleep(); const call = flaky([api(429, '{"error":{"message":"You exceeded your current quota"}}')]);
    const err = await withProviderRetry(call, policy, { sleep: s.sleep }).catch((e) => e);
    expect(err).toMatchObject({ kind: 'quota', waitedMs: 0, attempts: 1 });
    expect(s.waits).toEqual([]); expect(call.calls).toBe(1);
  });

  it('rethrows our own errors untouched and does not wait (a bad request, an unusable answer)', async () => {
    const s = fakeSleep(); const bad = api(400); const unusable = new Error('No object generated');
    expect(await withProviderRetry(flaky([bad]), policy, { sleep: s.sleep }).catch((e) => e)).toBe(bad);
    expect(await withProviderRetry(flaky([unusable]), policy, { sleep: s.sleep }).catch((e) => e)).toBe(unusable);
    expect(s.waits).toEqual([]);
  });

  it('after an abort it rethrows the original error and never waits or retries', async () => {
    const ac = new AbortController(); const s = fakeSleep(); const err = overloaded(); let calls = 0;
    const call = async () => { calls++; ac.abort(); throw err; };
    expect(await withProviderRetry(call, policy, { signal: ac.signal, sleep: s.sleep }).catch((e) => e)).toBe(err);
    expect(calls).toBe(1); expect(s.waits).toEqual([]);
  });

  it('an abort during a wait stops it at once (the real sleep rejects) and nothing is retried', async () => {
    const ac = new AbortController(); let calls = 0;
    const call = async () => { calls++; throw overloaded(); };
    const started = Date.now(); const p = withProviderRetry(call, { scheduleMs: [10_000], maxTotalWaitMs: 60_000 }, { signal: ac.signal, random: fixed(0.5) });
    setTimeout(() => ac.abort(new Error('cancelled')), 30);
    await expect(p).rejects.toThrow('cancelled');
    expect(Date.now() - started).toBeLessThan(2000); expect(calls).toBe(1);
  });

  it('a failing onWait or onRecovered cannot break the retry', async () => {
    const s = fakeSleep();
    const r = await withProviderRetry(flaky([overloaded()]), policy, { sleep: s.sleep, onWait: () => { throw new Error('db down'); }, onRecovered: async () => { throw new Error('db down'); } });
    expect(r).toBe('ok');
  });

  it('the default policy waits a few minutes in total, which is what survives a real overload', () => {
    const total = DEFAULT_RETRY_POLICY.scheduleMs.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(5 * 60_000);
    expect(total).toBeLessThanOrEqual(DEFAULT_RETRY_POLICY.maxTotalWaitMs);
  });
});

describe('abortableSleep', () => {
  it('resolves after the time, and rejects at once when already aborted', async () => {
    await expect(abortableSleep(20)).resolves.toBeUndefined();
    const ac = new AbortController(); ac.abort(new Error('stop'));
    await expect(abortableSleep(10_000, ac.signal)).rejects.toThrow('stop');
  });
});
