/**
 * Model options the backend can actually run. The ids are the ones shown in the pickers (settings `models` rows);
 * anything else (Claude, GPT, Qwen) is listed in settings but not connected yet.
 * The 2.5 family and the Pro models are not usable with the current Gemini key (retired for new users, no quota).
 */
export const CONNECTED_MODELS = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite · Google',
  'gemini-3-flash-preview': 'Gemini 3 Flash (preview) · Google',
  // Mistral (key in MISTRAL_API_KEY): Medium is the strongest; Magistral reasons; Codestral writes code.
  'mistral-medium-latest': 'Mistral Medium · Mistral',
  'mistral-small-latest': 'Mistral Small · Mistral',
  'magistral-medium-latest': 'Magistral Medium (reasoning) · Mistral',
  'codestral-latest': 'Codestral (code) · Mistral',
  // Groq (key in GROQ_API_KEY): fast open models.
  'openai/gpt-oss-120b': 'GPT-OSS 120B · Groq',
  'openai/gpt-oss-20b': 'GPT-OSS 20B · Groq',
  'qwen/qwen3.8-27b': 'Qwen 3.8 27B · Groq',
} as const;

export type ConnectedModelId = keyof typeof CONNECTED_MODELS;
export type ModelProvider = 'google' | 'mistral' | 'groq';

/** Which API serves a connected model. */
export const providerOf = (id: ConnectedModelId): ModelProvider =>
  id.startsWith('gemini') ? 'google' : /^(mistral|magistral|codestral)/.test(id) ? 'mistral' : 'groq';

/** The env key of each provider: its models are usable only when it is set. */
export const PROVIDER_KEY = { google: 'GOOGLE_GENERATIVE_AI_API_KEY', mistral: 'MISTRAL_API_KEY', groq: 'GROQ_API_KEY' } as const;

/** The models of one provider, for registering its picker row. */
export const modelsOf = (provider: ModelProvider): { id: string; label: string }[] =>
  (Object.keys(CONNECTED_MODELS) as ConnectedModelId[]).filter((id) => providerOf(id) === provider).map((id) => ({ id, label: CONNECTED_MODELS[id] }));

/** Default for every role and for chat. Fast, not a preview. */
export const DEFAULT_MODEL_ID: ConnectedModelId = 'gemini-3.5-flash-lite';

export const isConnectedModel = (id: string): id is ConnectedModelId => Object.hasOwn(CONNECTED_MODELS, id);
