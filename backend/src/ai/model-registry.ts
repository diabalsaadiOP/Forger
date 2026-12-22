import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { LanguageModel } from 'ai';
import type { Env } from '../config/env.js';
import { CONNECTED_MODELS, PROVIDER_KEY, isConnectedModel, providerOf, type ConnectedModelId } from './connected-models.js';

/** Call options for every model call: retries cover Gemini's transient 503s, the timeout bounds a stuck call. */
export const AI_TIMEOUT_MS = 90_000;
/** A tool loop is many requests (a slow model takes 30 to 50 s for one step), so the limit is on the whole loop and is much longer. */
export const AI_TOOL_LOOP_TIMEOUT_MS = 8 * 60_000;
export function aiCallOptions(signal?: AbortSignal, timeoutMs: number = AI_TIMEOUT_MS) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return { maxRetries: 3, abortSignal: signal ? AbortSignal.any([timeout, signal]) : timeout };
}

/** Turns a model option id from the pickers into a runnable language model, or says clearly why it cannot. */
@Injectable()
export class ModelRegistry {
  private google?: ReturnType<typeof createGoogleGenerativeAI>;
  private groq?: ReturnType<typeof createGroq>;
  private cloudflare?: ReturnType<typeof createOpenAICompatible>;
  private trinity?: ReturnType<typeof createOpenAICompatible>;

  constructor(private readonly config: ConfigService<Env, true>) {}

  /** 400 when the option is not connected, so callers reject it before doing any work. */
  assertConnected(optionId: string): void {
    if (!isConnectedModel(optionId)) {
      throw new BadRequestException(`Model "${optionId}" is not connected yet. Connected models: ${Object.keys(CONNECTED_MODELS).join(', ')}.`);
    }
  }

  /** For the pickers: keep only the options that can actually run. */
  connectedOnly<T extends { id: string }>(models: T[]): T[] {
    return models.filter((m) => isConnectedModel(m.id));
  }

  /** Whether the API key of the model's provider is set. */
  configured(optionId: string): boolean {
    if (!isConnectedModel(optionId)) return false;
    const provider = providerOf(optionId);
    return Boolean(this.config.get(PROVIDER_KEY[provider], { infer: true })) && (provider !== 'cloudflare' || Boolean(this.config.get('CLOUDFLARE_ACCOUNT_ID', { infer: true }))) && (provider !== 'trinity' || Boolean(this.config.get('TRINITY_BASE_URL', { infer: true })));
  }

  /** 400 for an unconnected option, 503 when the API key of its provider is missing. */
  languageModel(optionId: string): LanguageModel {
    this.assertConnected(optionId);
    const provider = providerOf(optionId as ConnectedModelId);
    const apiKey = this.config.get(PROVIDER_KEY[provider], { infer: true });
    if (!apiKey) throw new ServiceUnavailableException(`The ${provider} models are not configured: set ${PROVIDER_KEY[provider]} in backend/.env.`);
    if (provider === 'trinity') {
      const baseURL = this.config.get('TRINITY_BASE_URL', { infer: true });
      if (!baseURL) throw new ServiceUnavailableException('The self-hosted model is not configured: set TRINITY_BASE_URL in backend/.env.');
      return (this.trinity ??= createOpenAICompatible({ name: 'trinity', apiKey, baseURL, supportsStructuredOutputs: true }))(optionId);
    }
    if (provider === 'cloudflare') {
      const account = this.config.get('CLOUDFLARE_ACCOUNT_ID', { infer: true });
      if (!account) throw new ServiceUnavailableException('The cloudflare models are not configured: set CLOUDFLARE_ACCOUNT_ID in backend/.env.');
      return (this.cloudflare ??= createOpenAICompatible({ name: 'cloudflare', apiKey, supportsStructuredOutputs: true, baseURL: `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1` }))(optionId);
    }
    if (provider === 'groq') return (this.groq ??= createGroq({ apiKey }))(optionId);
    return (this.google ??= createGoogleGenerativeAI({ apiKey }))(optionId);
  }
}
