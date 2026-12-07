/**
 * Model options the backend can actually run. The ids are the ones shown in the pickers (settings `models` rows);
 * anything else (Claude, GPT, Qwen) is listed in settings but not connected yet.
 * The 2.5 family and the Pro models are not usable with the current key (retired for new users, no quota).
 */
export const CONNECTED_MODELS = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite · Google',
  'gemini-3-flash-preview': 'Gemini 3 Flash (preview) · Google',
} as const;

export type ConnectedModelId = keyof typeof CONNECTED_MODELS;

/** Default for every role and for chat. Fast, not a preview. */
export const DEFAULT_MODEL_ID: ConnectedModelId = 'gemini-3.5-flash-lite';

export const isConnectedModel = (id: string): id is ConnectedModelId => Object.hasOwn(CONNECTED_MODELS, id);
