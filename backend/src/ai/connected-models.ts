/**
 * Model options the backend can actually run. The ids are the ones shown in the pickers (settings `models` rows);
 * anything else (Claude, GPT, Qwen) is listed in settings but not connected yet.
 * The 2.5 family and the Pro models are not usable with the current Gemini key (retired for new users, no quota).
 */
export const CONNECTED_MODELS = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite · Google',
  'gemini-3-flash-preview': 'Gemini 3 Flash (preview) · Google',
  // Groq (key in GROQ_API_KEY): fast open models.
  'openai/gpt-oss-120b': 'GPT-OSS 120B · Groq',
  'openai/gpt-oss-20b': 'GPT-OSS 20B · Groq',
  'qwen/qwen3.8-27b': 'Qwen 3.8 27B · Groq',
  // A self-hosted vLLM server (TRINITY_BASE_URL and TRINITY_API_KEY). A reasoning model: fine for structured answers, unreliable with tools.
  'trinity-mini': 'Trinity Mini · Self-hosted',
  // Cloudflare Workers AI (CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID): the free-tier text models that returned a valid structured (JSON schema) answer on a real call.
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': 'Llama 3.3 70B · Cloudflare',
  '@cf/meta/llama-4-scout-17b-16e-instruct': 'Llama 4 Scout 17B · Cloudflare',
  '@cf/mistralai/mistral-small-3.1-24b-instruct': 'Mistral Small 3.1 24B · Cloudflare',
  '@cf/qwen/qwen2.5-coder-32b-instruct': 'Qwen 2.5 Coder 32B · Cloudflare',
} as const;

export type ConnectedModelId = keyof typeof CONNECTED_MODELS;
export type ModelProvider = 'google' | 'groq' | 'cloudflare' | 'trinity';

/** Which API serves a connected model. */
export const providerOf = (id: ConnectedModelId): ModelProvider =>
  id.startsWith('gemini') ? 'google' : id.startsWith('@cf/') ? 'cloudflare' : id.startsWith('trinity') ? 'trinity' : 'groq';

/** The env key of each provider: its models are usable only when it is set. */
export const PROVIDER_KEY = { google: 'GOOGLE_GENERATIVE_AI_API_KEY', groq: 'GROQ_API_KEY', cloudflare: 'CLOUDFLARE_API_TOKEN', trinity: 'TRINITY_API_KEY' } as const;

/** The models of one provider, for registering its picker row. */
export const modelsOf = (provider: ModelProvider): { id: string; label: string }[] =>
  (Object.keys(CONNECTED_MODELS) as ConnectedModelId[]).filter((id) => providerOf(id) === provider).map((id) => ({ id, label: CONNECTED_MODELS[id] }));

/** Default for every role and for chat. Fast, not a preview. */
export const DEFAULT_MODEL_ID: ConnectedModelId = 'gemini-3.5-flash-lite';

export const isConnectedModel = (id: string): id is ConnectedModelId => Object.hasOwn(CONNECTED_MODELS, id);
