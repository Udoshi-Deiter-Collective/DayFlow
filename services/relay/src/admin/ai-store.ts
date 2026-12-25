import { GEMINI_VOICE_IDS } from '../assistant/gemini.js';
import { currentGeminiModel, GEMINI_MODELS } from '../assistant/gemini-models.js';
import type { AiProviderConfig, RelayConfig, TtsProviderConfig } from '../config.js';
import { decryptSecret, encryptSecret } from '../crypto/envelope.js';
import type { AdminRepository } from '../db/admin-repository.js';

const SETTINGS_KEY = 'ai_credentials';
const AAD_SUBJECT = 'system:ai';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com';
const DEFAULT_FAST_MODEL = GEMINI_MODELS.fast;
const DEFAULT_PRO_MODEL = GEMINI_MODELS.pro;
const DEFAULT_LIVE_MODEL = GEMINI_MODELS.live;
const DEFAULT_TTS_MODEL = GEMINI_MODELS.tts;

export type AdminAiOverrideMode = 'gemini' | 'disabled';

interface StoredAiOverride {
  readonly mode: AdminAiOverrideMode;
  readonly apiKeyEnvelope?: string; // base64 AES-256-GCM envelope
  readonly model?: string;
  readonly proModel?: string;
  readonly liveModel?: string;
  readonly ttsModel?: string;
  readonly ttsVoice?: string;
  readonly searchGrounding?: boolean;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

export interface AdminAiConfigSummary {
  readonly configured: boolean;
  readonly provider: AiProviderConfig['provider'];
  readonly source: 'admin' | 'admin_disabled' | 'env' | 'none';
  readonly adminOverrideActive: boolean;
  readonly envConfigured: boolean;
  readonly hasApiKey: boolean;
  readonly model: string | null;
  readonly proModel: string | null;
  readonly liveModel: string | null;
  readonly ttsModel: string | null;
  readonly ttsVoice: string;
  readonly searchGrounding: boolean;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
}

export interface SaveAdminAiInput {
  readonly mode: AdminAiOverrideMode;
  readonly geminiApiKey?: string;
  readonly model?: string;
  readonly proModel?: string;
  readonly liveModel?: string;
  readonly ttsModel?: string;
  readonly ttsVoice?: string;
  readonly searchGrounding?: boolean;
  readonly verify?: boolean;
}

type MutableRelayConfig = {
  -readonly [K in keyof RelayConfig]: RelayConfig[K];
};

function encryptApiKey(masterKey: Buffer, plaintext: string): string {
  return encryptSecret(
    masterKey,
    Buffer.from(plaintext, 'utf8'),
    AAD_SUBJECT,
    'ai-api-key:gemini',
  ).toString('base64');
}

function decryptApiKey(masterKey: Buffer, envelopeB64: string): string | null {
  try {
    return decryptSecret(
      masterKey,
      Buffer.from(envelopeB64, 'base64'),
      AAD_SUBJECT,
      'ai-api-key:gemini',
    ).toString('utf8');
  } catch {
    return null;
  }
}

function parseStoredOverride(raw: unknown): StoredAiOverride | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const mode = obj['mode'] === 'disabled' ? 'disabled' : obj['mode'] === 'gemini' ? 'gemini' : null;
  if (!mode) return null;
  return {
    mode,
    ...(typeof obj['apiKeyEnvelope'] === 'string' ? { apiKeyEnvelope: obj['apiKeyEnvelope'] } : {}),
    ...(typeof obj['model'] === 'string' && obj['model'].trim()
      ? { model: currentGeminiModel(obj['model'].trim()) }
      : {}),
    ...(typeof obj['proModel'] === 'string' && obj['proModel'].trim()
      ? { proModel: currentGeminiModel(obj['proModel'].trim()) }
      : {}),
    ...(typeof obj['liveModel'] === 'string' && obj['liveModel'].trim()
      ? { liveModel: currentGeminiModel(obj['liveModel'].trim()) }
      : {}),
    ...(typeof obj['ttsModel'] === 'string' && obj['ttsModel'].trim()
      ? { ttsModel: currentGeminiModel(obj['ttsModel'].trim()) }
      : {}),
    ...(typeof obj['ttsVoice'] === 'string' && GEMINI_VOICE_IDS.has(obj['ttsVoice'].trim())
      ? { ttsVoice: obj['ttsVoice'].trim() }
      : {}),
    ...(typeof obj['searchGrounding'] === 'boolean'
      ? { searchGrounding: obj['searchGrounding'] }
      : {}),
    updatedAt: typeof obj['updatedAt'] === 'string' ? obj['updatedAt'] : new Date().toISOString(),
    updatedBy: typeof obj['updatedBy'] === 'string' ? obj['updatedBy'] : 'admin',
  };
}

export interface AiCredentialManager {
  hydrate(): Promise<void>;
  getSummary(): Promise<AdminAiConfigSummary>;
  save(
    input: SaveAdminAiInput,
    updatedBy: string,
    fetchFn?: typeof fetch,
  ): Promise<{ readonly updatedKey: boolean; readonly summary: AdminAiConfigSummary }>;
  revertToEnv(): Promise<{ readonly cleared: boolean; readonly summary: AdminAiConfigSummary }>;
}

/**
 * Manages AES-256-GCM encrypted Gemini AI credentials in `system_settings`
 * and atomically swaps `config.ai` & `config.tts` with zero restart.
 *
 * Clearly distinguishes:
 * - `mode: 'disabled'` -> explicitly turns AI off even if `.env` has a key.
 * - `revertToEnv()` (`DELETE`) -> removes admin override and restores `.env` defaults.
 */
export function createAiCredentialManager(opts: {
  readonly config: RelayConfig;
  readonly baseEnvAi: AiProviderConfig;
  readonly baseEnvTts: TtsProviderConfig;
  readonly adminRepo: AdminRepository;
}): AiCredentialManager {
  const { config, baseEnvAi, baseEnvTts, adminRepo } = opts;
  const mutableConfig = config as MutableRelayConfig;

  function applyOverride(entry: StoredAiOverride | null): void {
    if (!entry) {
      mutableConfig.ai = { ...baseEnvAi };
      mutableConfig.tts = { ...baseEnvTts };
      return;
    }

    if (entry.mode === 'disabled') {
      mutableConfig.ai = {
        provider: 'none',
        apiKey: null,
        baseUrl: null,
        model: null,
        proModel: null,
        liveModel: null,
        ttsModel: null,
        searchGrounding: false,
      };
      mutableConfig.tts =
        baseEnvTts.provider === 'gemini'
          ? { provider: 'none', apiKey: null, baseUrl: null, voice: 'Kore' }
          : { ...baseEnvTts };
      return;
    }

    const apiKey = entry.apiKeyEnvelope
      ? decryptApiKey(config.masterKey, entry.apiKeyEnvelope)
      : null;
    if (!apiKey) {
      mutableConfig.ai = { ...baseEnvAi };
      mutableConfig.tts = { ...baseEnvTts };
      return;
    }

    const voice = entry.ttsVoice && GEMINI_VOICE_IDS.has(entry.ttsVoice) ? entry.ttsVoice : 'Kore';
    mutableConfig.ai = {
      provider: 'gemini',
      apiKey,
      baseUrl: GEMINI_BASE_URL,
      model: entry.model || DEFAULT_FAST_MODEL,
      proModel: entry.proModel || DEFAULT_PRO_MODEL,
      liveModel: entry.liveModel || DEFAULT_LIVE_MODEL,
      ttsModel: entry.ttsModel || DEFAULT_TTS_MODEL,
      searchGrounding: entry.searchGrounding ?? true,
    };
    mutableConfig.tts = {
      provider: 'gemini',
      apiKey,
      baseUrl: GEMINI_BASE_URL,
      voice,
    };
  }

  async function loadStored(): Promise<StoredAiOverride | null> {
    const raw = await adminRepo.getRawSystemSetting(SETTINGS_KEY);
    return parseStoredOverride(raw?.value);
  }

  function buildSummary(entry: StoredAiOverride | null): AdminAiConfigSummary {
    const active = config.ai;
    const envConfigured = baseEnvAi.provider !== 'none';
    const adminValid = Boolean(
      entry &&
        (entry.mode === 'disabled' ||
          (entry.apiKeyEnvelope && decryptApiKey(config.masterKey, entry.apiKeyEnvelope))),
    );
    const source: AdminAiConfigSummary['source'] = adminValid
      ? entry?.mode === 'disabled'
        ? 'admin_disabled'
        : 'admin'
      : envConfigured
        ? 'env'
        : 'none';

    return {
      configured: active.provider !== 'none',
      provider: active.provider,
      source,
      adminOverrideActive: adminValid,
      envConfigured,
      hasApiKey: Boolean(active.apiKey),
      model: active.model,
      proModel: active.proModel,
      liveModel: active.liveModel,
      ttsModel: active.ttsModel,
      ttsVoice: config.tts.voice || 'Kore',
      searchGrounding: active.searchGrounding,
      updatedAt: adminValid ? (entry?.updatedAt ?? null) : null,
      updatedBy: adminValid ? (entry?.updatedBy ?? null) : null,
    };
  }

  return {
    async hydrate() {
      const entry = await loadStored();
      applyOverride(entry);
    },

    async getSummary() {
      const entry = await loadStored();
      return buildSummary(entry);
    },

    async save(input, updatedBy, fetchFn = fetch) {
      const existing = await loadStored();
      if (input.mode === 'disabled') {
        const next: StoredAiOverride = {
          mode: 'disabled',
          updatedAt: new Date().toISOString(),
          updatedBy,
        };
        await adminRepo.setRawSystemSetting(SETTINGS_KEY, next, updatedBy);
        applyOverride(next);
        return { updatedKey: false, summary: buildSummary(next) };
      }

      const rawKey = input.geminiApiKey?.trim() ?? '';
      let apiKeyEnvelope: string;
      let plaintextKeyForVerify: string;
      let updatedKey = false;

      if (rawKey.length > 0) {
        if (rawKey.length < 16) {
          throw new Error('Gemini API key must be at least 16 characters.');
        }
        plaintextKeyForVerify = rawKey;
        apiKeyEnvelope = encryptApiKey(config.masterKey, rawKey);
        updatedKey = true;
      } else if (existing?.apiKeyEnvelope) {
        const dec = decryptApiKey(config.masterKey, existing.apiKeyEnvelope);
        if (!dec) {
          throw new Error('Existing encrypted Gemini API key could not be decrypted; re-enter it.');
        }
        plaintextKeyForVerify = dec;
        apiKeyEnvelope = existing.apiKeyEnvelope;
      } else {
        throw new Error('Gemini API key is required when enabling Gemini for the first time.');
      }

      // Validate replacement key BEFORE activating it in runtime config.
      if (input.verify) {
        const check = await fetchFn(`${GEMINI_BASE_URL}/v1beta/models?pageSize=1`, {
          headers: { 'x-goog-api-key': plaintextKeyForVerify },
          signal: AbortSignal.timeout(10_000),
        });
        if (!check.ok) {
          throw new Error(`Gemini API key verification failed (HTTP ${check.status}).`);
        }
      }

      const voice =
        input.ttsVoice && GEMINI_VOICE_IDS.has(input.ttsVoice.trim())
          ? input.ttsVoice.trim()
          : (existing?.ttsVoice ?? 'Kore');

      const next: StoredAiOverride = {
        mode: 'gemini',
        apiKeyEnvelope,
        model: input.model?.trim() || existing?.model || DEFAULT_FAST_MODEL,
        proModel: input.proModel?.trim() || existing?.proModel || DEFAULT_PRO_MODEL,
        liveModel: input.liveModel?.trim() || existing?.liveModel || DEFAULT_LIVE_MODEL,
        ttsModel: input.ttsModel?.trim() || existing?.ttsModel || DEFAULT_TTS_MODEL,
        ttsVoice: voice,
        searchGrounding: input.searchGrounding ?? existing?.searchGrounding ?? true,
        updatedAt: new Date().toISOString(),
        updatedBy,
      };

      await adminRepo.setRawSystemSetting(SETTINGS_KEY, next, updatedBy);
      applyOverride(next);
      return { updatedKey, summary: buildSummary(next) };
    },

    async revertToEnv() {
      const existing = await loadStored();
      if (!existing) {
        return { cleared: false, summary: buildSummary(null) };
      }
      await adminRepo.deleteRawSystemSetting(SETTINGS_KEY);
      applyOverride(null);
      return { cleared: true, summary: buildSummary(null) };
    },
  };
}
