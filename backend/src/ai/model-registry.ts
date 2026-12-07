import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { LanguageModel } from 'ai';
import type { Env } from '../config/env.js';
import { CONNECTED_MODELS, isConnectedModel } from './connected-models.js';

/** Call options for every model call: retries cover Gemini's transient 503s, the timeout bounds a stuck call. */
export const AI_TIMEOUT_MS = 90_000;
export function aiCallOptions(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(AI_TIMEOUT_MS);
  return { maxRetries: 3, abortSignal: signal ? AbortSignal.any([timeout, signal]) : timeout };
}

/** Turns a model option id from the pickers into a runnable language model, or says clearly why it cannot. */
@Injectable()
export class ModelRegistry {
  private google?: ReturnType<typeof createGoogleGenerativeAI>;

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

  /** 400 for an unconnected option, 503 when the API key is missing. */
  languageModel(optionId: string): LanguageModel {
    this.assertConnected(optionId);
    const apiKey = this.config.get('GOOGLE_GENERATIVE_AI_API_KEY', { infer: true });
    if (!apiKey) throw new ServiceUnavailableException('AI is not configured: set GOOGLE_GENERATIVE_AI_API_KEY in backend/.env.');
    this.google ??= createGoogleGenerativeAI({ apiKey });
    return this.google(optionId);
  }
}
