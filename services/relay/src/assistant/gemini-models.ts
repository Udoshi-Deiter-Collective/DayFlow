/** The Gemini models Glance uses unless the admin names others. */
export const GEMINI_MODELS = {
  fast: 'gemini-4-hydrogen',
  pro: 'gemini-4-neon',
  live: 'gemini-3.8-live',
  tts: 'gemini-3.8-flash-lite-tts',
} as const;

/**
 * Google answers 404 for the first two since they were retired for newer keys. The others still work,
 * but the speech model often takes longer than a listener waits. A name saved in the admin settings before that must
 * not keep Glance broken, so it is replaced when it is read.
 */
const REPLACED: Readonly<Record<string, string>> = {
  'gemini-2.5-flash': GEMINI_MODELS.fast,
  'gemini-2.5-pro': GEMINI_MODELS.pro,
  'gemini-2.5-flash-preview-tts': GEMINI_MODELS.tts,
  'gemini-2.5-flash-native-audio-preview-09-2025': GEMINI_MODELS.live,
  'gemini-2.5-flash-native-audio-preview-12-2025': GEMINI_MODELS.live,
};

export const currentGeminiModel = (model: string): string => REPLACED[model] ?? model;

/**
 * Low effort, because people wait for the answer. Models before Gemini 3 refuse the setting.
 */
export const lowEffort = (
  model: string,
): { readonly thinkingConfig?: { readonly thinkingLevel: 'low' } } =>
  /^gemini-(?:[3-9]|\d{2,})[.-]/.test(model) ? { thinkingConfig: { thinkingLevel: 'low' } } : {};

/** From Gemini 3 on, speech models say a style note aloud instead of following it. */
export const followsSpokenStyle = (model: string): boolean => model.startsWith('gemini-2.5-');
