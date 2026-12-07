import { APICallError, RetryError } from 'ai';
import { classifyProviderError } from './provider-errors.js';

const api = (statusCode: number | undefined, over: { isRetryable?: boolean; responseBody?: string } = {}) =>
  new APICallError({ message: 'x', url: 'https://example/v1', requestBodyValues: {}, statusCode, isRetryable: over.isRetryable ?? false, responseBody: over.responseBody });
const retryInfo = (delay: string) => JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: delay }] } });

describe('classifyProviderError', () => {
  it.each([500, 502, 503, 504, 529, 408])('treats HTTP %d as transient', (s) => {
    expect(classifyProviderError(api(s))).toEqual({ kind: 'transient', status: s });
  });

  it('a 429 that says when to retry is a transient rate limit, with the wait', () => {
    expect(classifyProviderError(api(429, { responseBody: retryInfo('37s') }))).toEqual({ kind: 'transient', status: 429, retryAfterMs: 37_000 });
    expect(classifyProviderError(api(429, { responseBody: retryInfo('1.2s') })).retryAfterMs).toBe(1_200);
    expect(classifyProviderError(api(429, { responseBody: retryInfo('99999s') })).retryAfterMs).toBe(300_000); // capped
  });

  it('a 429 with no retry hint is an exhausted quota (this key has none for the model): waiting does not help', () => {
    expect(classifyProviderError(api(429, { responseBody: '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"You exceeded your current quota"}}' }))).toEqual({ kind: 'quota', status: 429 });
    expect(classifyProviderError(api(429)).kind).toBe('quota');
    expect(classifyProviderError(api(429, { responseBody: 'not json' })).kind).toBe('quota');
  });

  it.each([400, 401, 403, 404])('our request or key is wrong with HTTP %d: not retried', (s) => {
    expect(classifyProviderError(api(s)).kind).toBe('other');
  });

  it('a request that never got an answer is transient only when the SDK says it is retryable', () => {
    expect(classifyProviderError(api(undefined, { isRetryable: true })).kind).toBe('transient');
    expect(classifyProviderError(api(undefined, { isRetryable: false })).kind).toBe('other');
  });

  it("unwraps the SDK's RetryError and judges the last error", () => {
    const wrapped = new RetryError({ message: 'Failed after 4 attempts', reason: 'maxRetriesExceeded', errors: [api(503), api(503)] });
    expect(classifyProviderError(wrapped).kind).toBe('transient');
    expect(classifyProviderError(new RetryError({ message: 'Failed', reason: 'maxRetriesExceeded', errors: [api(400)] })).kind).toBe('other');
  });

  it('a timeout and a dropped connection are transient, an unusable answer is not', () => {
    const timeout = new Error('The operation was aborted due to timeout'); timeout.name = 'TimeoutError';
    expect(classifyProviderError(timeout).kind).toBe('transient');
    expect(classifyProviderError(new TypeError('fetch failed')).kind).toBe('transient');
    expect(classifyProviderError(Object.assign(new Error('boom'), { cause: { code: 'ECONNRESET' } })).kind).toBe('transient');
    expect(classifyProviderError(new Error('No object generated: response did not match schema')).kind).toBe('other');
    expect(classifyProviderError('a string')).toEqual({ kind: 'other' });
    expect(classifyProviderError(undefined)).toEqual({ kind: 'other' });
  });

  it('a manual abort is not transient', () => {
    const abort = new Error('This operation was aborted'); abort.name = 'AbortError';
    expect(classifyProviderError(abort).kind).toBe('other');
  });
});
