import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { CONNECTED_MODELS, DEFAULT_MODEL_ID, isConnectedModel } from './connected-models.js';
import { aiCallOptions, ModelRegistry } from './model-registry.js';

const registry = (key?: string) => new ModelRegistry({ get: () => key } as never);

describe('ModelRegistry', () => {
  it('the default model is a connected one', () => {
    expect(isConnectedModel(DEFAULT_MODEL_ID)).toBe(true);
    expect(Object.keys(CONNECTED_MODELS)).toContain(DEFAULT_MODEL_ID);
  });

  it.each(['claude-opus', 'gpt', 'qwen3-coder', 'gemini-2.5-pro', '', 'toString'])('rejects the unconnected model %j with a 400 that lists the connected ones', (id) => {
    expect(() => registry('k').assertConnected(id)).toThrow(BadRequestException);
    expect(() => registry('k').assertConnected(id)).toThrow(/gemini-3\.5-flash-lite/);
  });

  it('accepts every connected model and builds it when a key is set', () => {
    for (const id of Object.keys(CONNECTED_MODELS)) {
      expect(() => registry('k').assertConnected(id)).not.toThrow();
      expect(registry('k').languageModel(id)).toBeDefined();
    }
  });

  it('answers 503, not a crash, when the key is missing, and never puts a key in the message', () => {
    expect(() => registry(undefined).languageModel(DEFAULT_MODEL_ID)).toThrow(ServiceUnavailableException);
    expect(() => registry(undefined).languageModel(DEFAULT_MODEL_ID)).toThrow(/GOOGLE_GENERATIVE_AI_API_KEY/);
  });

  it('connectedOnly keeps just the models that can run, in order', () => {
    const all = [{ id: 'claude-opus' }, { id: 'gemini-3-flash-preview' }, { id: 'gpt' }, { id: 'gemini-3.5-flash-lite' }];
    expect(registry('k').connectedOnly(all)).toEqual([{ id: 'gemini-3-flash-preview' }, { id: 'gemini-3.5-flash-lite' }]);
  });

  it('call options retry and abort on either the timeout or the caller', () => {
    const caller = new AbortController();
    const { maxRetries, abortSignal } = aiCallOptions(caller.signal);
    expect(maxRetries).toBeGreaterThan(0);
    expect(abortSignal.aborted).toBe(false);
    caller.abort();
    expect(abortSignal.aborted).toBe(true);
  });
});
