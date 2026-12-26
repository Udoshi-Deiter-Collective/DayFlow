import { createPrivateKey, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import { GEMINI_MODELS } from './assistant/gemini-models.js';
import { type ChatConfig, parseChatConfig } from './chat/config.js';
import { type MessengerConfig, parseMessengerConfig } from './messenger/config.js';
import { parseReportDays } from './messenger/retention.js';

export interface OAuthProviderConfig {
  readonly google: { readonly clientId: string; readonly clientSecret: string } | null;
  readonly github: { readonly clientId: string; readonly clientSecret: string } | null;
  readonly microsoft: {
    readonly clientId: string;
    readonly clientSecret: string;
    /** `common` | `organizations` | `consumers` | a tenant GUID. */
    readonly tenant: string;
  } | null;
  readonly apple: {
    readonly clientId: string;
    readonly teamId: string;
    readonly keyId: string;
    readonly privateKeyPem: string;
  } | null;
  readonly slack: { readonly clientId: string; readonly clientSecret: string } | null;
  readonly dropbox: { readonly clientId: string; readonly clientSecret: string } | null;
  readonly spotify: { readonly clientId: string; readonly clientSecret: string } | null;
}

export type AiProviderName = 'none' | 'anthropic' | 'gemini' | 'openai' | 'ollama';

export interface AiProviderConfig {
  readonly provider: AiProviderName;
  readonly apiKey: string | null;
  readonly baseUrl: string | null;
  readonly model: string | null;
  readonly proModel: string | null;
  readonly liveModel: string | null;
  readonly ttsModel: string | null;
  readonly searchGrounding: boolean;
}

export type TtsProviderName = 'none' | 'gemini' | 'openai' | 'elevenlabs' | 'piper';

export interface TtsProviderConfig {
  readonly provider: TtsProviderName;
  readonly apiKey: string | null;
  readonly baseUrl: string | null;
  readonly voice: string;
}

export interface RelayConfig {
  readonly bind: string;
  readonly port: number;
  readonly isLocalOnlyBind: boolean;
  readonly publicUrl: string;
  readonly webOrigin: string;
  readonly webAppLandingPath: string;
  readonly allowOrigins: readonly string[];
  readonly trustProxy: number;
  /** Ciphertext one account may store for sync. */
  readonly syncQuotaBytes: number;
  readonly logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  readonly databaseUrl: string;
  readonly databaseMigrateUrl: string | null;
  readonly redisUrl: string;
  readonly smtpUrl: string;
  readonly smtpFrom: string;
  readonly emailAuthEnabled: boolean;
  readonly testAdminEmail: string | null;
  readonly testAdminName: string;
  readonly adminUsername: string;
  readonly adminPassword: string;
  readonly webInternalUrl: string;
  readonly masterKey: Buffer;
  readonly tokenHmacKey: Buffer;
  readonly jwtPrivateKey: KeyObject;
  readonly oauth: OAuthProviderConfig;
  readonly ai: AiProviderConfig;
  readonly tts: TtsProviderConfig;
  /** Days a closed messenger report is kept. Read also while the messenger is off. */
  readonly messengerReportDays: number;
  /** Null while the messenger is switched off. */
  readonly messenger: MessengerConfig | null;
  readonly chat: ChatConfig;
  readonly secretValuesForRedaction: readonly string[];
}

export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(
      `Relay configuration invalid (refusing to boot):\n${issues.map((i) => `  - ${i}`).join('\n')}`,
    );
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

function decodeBase64Key(raw: string, label: string, minBytes: number): Buffer {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`${label} is required`);
  }
  // Accept standard base64 or base64url.
  const normalized = trimmed.replaceAll('-', '+').replaceAll('_', '/');
  if (!/^[A-Za-z0-9+/]+=*$/.test(normalized)) {
    throw new Error(`${label} must be valid base64 or base64url`);
  }
  const buf = Buffer.from(normalized, 'base64');
  if (buf.length < minBytes) {
    throw new Error(`${label} must decode to at least ${minBytes} bytes (got ${buf.length})`);
  }
  return buf;
}

function parseEd25519PrivateKey(raw: string, label: string): KeyObject {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`${label} is required`);
  }
  const pem = trimmed.includes('BEGIN PRIVATE KEY')
    ? trimmed.replaceAll('\\n', '\n')
    : Buffer.from(trimmed, 'base64').toString('utf8');
  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new Error(
      `${label} must be a valid PKCS8 PEM (raw or base64-encoded) Ed25519 private key`,
    );
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`${label} must be Ed25519 (got ${key.asymmetricKeyType ?? 'unknown'})`);
  }
  return key;
}

export function isLocalOnlyBind(bind: string): boolean {
  const normalized = bind.trim().toLowerCase();
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === 'localhost';
}

const rawEnvSchema = z.object({
  DAYFLOW_RELAY_BIND: z.string().trim().min(1).default('127.0.0.1'),
  DAYFLOW_RELAY_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  DAYFLOW_PUBLIC_URL: z.string().trim().url().default('http://127.0.0.1:8787'),
  DAYFLOW_WEB_ORIGIN: z.string().trim().url().default('http://127.0.0.1:5173'),
  DAYFLOW_ALLOW_ORIGINS: z
    .string()
    .trim()
    .min(1, 'DAYFLOW_ALLOW_ORIGINS is required (comma-separated origins)'),
  DAYFLOW_MESSENGER_REPORT_DAYS: z.string().optional(),
  DAYFLOW_TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  DAYFLOW_SYNC_QUOTA_MB: z.coerce.number().int().min(1).max(100_000).default(500),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL is required'),
  DATABASE_MIGRATE_URL: z.string().trim().optional(),
  REDIS_URL: z.string().trim().min(1, 'REDIS_URL is required'),
  SMTP_URL: z.string().trim().min(1, 'SMTP_URL is required'),
  SMTP_FROM: z.string().trim().min(3, 'SMTP_FROM is required'),
  DAYFLOW_EMAIL_AUTH_ENABLED: z.enum(['0', '1']).default('1'),
  DAYFLOW_TEST_ADMIN_EMAIL: z
    .union([z.literal(''), z.string().trim().email().max(254)])
    .default(''),
  DAYFLOW_TEST_ADMIN_NAME: z.string().trim().min(1).max(40).default('Ashok'),
  DAYFLOW_ADMIN_USERNAME: z.string().trim().min(1).max(64).default('admin'),
  DAYFLOW_ADMIN_PASSWORD: z.string().min(1).max(256).default('sysadmin'),
  DAYFLOW_WEB_INTERNAL_URL: z.string().trim().url().default('http://127.0.0.1:4180'),
  DAYFLOW_MASTER_KEY: z.string().trim().min(1, 'DAYFLOW_MASTER_KEY is required'),
  DAYFLOW_TOKEN_HMAC_KEY: z.string().trim().min(1, 'DAYFLOW_TOKEN_HMAC_KEY is required'),
  DAYFLOW_JWT_PRIVATE_KEY: z.string().trim().min(1, 'DAYFLOW_JWT_PRIVATE_KEY is required'),
  GOOGLE_CLIENT_ID: z.string().trim().optional(),
  GOOGLE_CLIENT_SECRET: z.string().trim().optional(),
  GITHUB_CLIENT_ID: z.string().trim().optional(),
  GITHUB_CLIENT_SECRET: z.string().trim().optional(),
  MICROSOFT_CLIENT_ID: z.string().trim().optional(),
  MICROSOFT_CLIENT_SECRET: z.string().trim().optional(),
  MICROSOFT_TENANT: z
    .string()
    .trim()
    .regex(
      /^(common|organizations|consumers|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
      'MICROSOFT_TENANT must be common, organizations, consumers, or a tenant GUID',
    )
    .default('common'),
  APPLE_CLIENT_ID: z.string().trim().optional(),
  APPLE_TEAM_ID: z.string().trim().optional(),
  APPLE_KEY_ID: z.string().trim().optional(),
  APPLE_PRIVATE_KEY: z.string().trim().optional(),
  SLACK_CLIENT_ID: z.string().trim().optional(),
  SLACK_CLIENT_SECRET: z.string().trim().optional(),
  DROPBOX_CLIENT_ID: z.string().trim().optional(),
  DROPBOX_CLIENT_SECRET: z.string().trim().optional(),
  SPOTIFY_CLIENT_ID: z.string().trim().optional(),
  SPOTIFY_CLIENT_SECRET: z.string().trim().optional(),
  DAYFLOW_AI_PROVIDER: z.enum(['none', 'anthropic', 'gemini', 'openai', 'ollama']).default('none'),
  ANTHROPIC_API_KEY: z.string().trim().optional(),
  GEMINI_API_KEY: z.string().trim().optional(),
  OPENAI_API_KEY: z.string().trim().optional(),
  OLLAMA_BASE_URL: z.string().trim().default('http://127.0.0.1:11434'),
  DAYFLOW_AI_MODEL: z.string().trim().optional(),
  DAYFLOW_AI_PRO_MODEL: z.string().trim().optional(),
  DAYFLOW_GEMINI_LIVE_MODEL: z.string().trim().optional(),
  DAYFLOW_GEMINI_TTS_MODEL: z.string().trim().optional(),
  DAYFLOW_GEMINI_SEARCH_GROUNDING: z.enum(['0', '1']).default('1'),
  DAYFLOW_TTS_PROVIDER: z.enum(['none', 'gemini', 'openai', 'elevenlabs', 'piper']).default('none'),
  ELEVENLABS_API_KEY: z.string().trim().optional(),
  PIPER_BASE_URL: z.string().trim().default('http://127.0.0.1:5000'),
  DAYFLOW_TTS_VOICE: z.string().trim().optional(),
  DAYFLOW_LEGACY_ALPHA: z.enum(['0', '1']).default('0'),
  DAYFLOW_MESSENGER_ENABLED: z.enum(['0', '1']).default('0'),
  DAYFLOW_MATRIX_SERVER_NAME: z.string().optional(),
  DAYFLOW_MATRIX_PUBLIC_URL: z.string().optional(),
  DAYFLOW_MATRIX_INTERNAL_URL: z.string().optional(),
  DAYFLOW_MATRIX_JWT_PRIVATE_KEY: z.string().optional(),
  DAYFLOW_MATRIX_POLICY_SECRET: z.string().optional(),
  DAYFLOW_MATRIX_OPEN_DIRECTORY: z.string().optional(),
  DAYFLOW_MATRIX_PLAINTEXT: z.string().optional(),
  DAYFLOW_MESSENGER_MINORS_ENABLED: z.string().optional(),
  DAYFLOW_MESSENGER_INVITES_PER_DAY: z.string().optional(),
  DAYFLOW_MESSENGER_NEW_ACCOUNT_INVITES_PER_DAY: z.string().optional(),
  DAYFLOW_MESSENGER_NEW_ACCOUNT_DAYS: z.string().optional(),
  DAYFLOW_MESSENGER_PENDING_REQUESTS_MAX: z.string().optional(),
  DAYFLOW_MESSENGER_WRONG_CODES_PER_HOUR: z.string().optional(),
  DAYFLOW_MESSENGER_REPORTS_PER_DAY: z.string().optional(),
  DAYFLOW_MESSENGER_ACCOUNTS: z.string().optional(),
  DAYFLOW_CALLS_ENABLED: z.string().optional(),
  DAYFLOW_LIVEKIT_URL: z.string().optional(),
  DAYFLOW_LIVEKIT_INTERNAL_URL: z.string().optional(),
  DAYFLOW_LIVEKIT_API_KEY: z.string().optional(),
  DAYFLOW_LIVEKIT_API_SECRET: z.string().optional(),
  DAYFLOW_WEBPUSH_PRIVATE_KEY: z.string().optional(),
  DAYFLOW_WEBPUSH_SUBJECT: z.string().optional(),
  DAYFLOW_MATRIX_PUSH_GATEWAY_URL: z.string().optional(),
});

function extractUrlPassword(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    return parsed.password ? decodeURIComponent(parsed.password) : null;
  } catch {
    return null;
  }
}

export function loadConfig(env: Readonly<Record<string, string | undefined>>): RelayConfig {
  const issues: string[] = [];
  const parsed = rawEnvSchema.safeParse(env);
  if (!parsed.success) {
    for (const err of parsed.error.issues) {
      const key = err.path.join('.') || 'env';
      issues.push(`${key}: ${err.message}`);
    }
    throw new ConfigError(issues);
  }
  const v = parsed.data;

  const allowOrigins = v.DAYFLOW_ALLOW_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowOrigins.length === 0) {
    issues.push('DAYFLOW_ALLOW_ORIGINS must include at least one valid origin');
  }
  for (const origin of allowOrigins) {
    if (origin === '*') {
      issues.push('DAYFLOW_ALLOW_ORIGINS must never be wildcard "*" when credentials are used');
      continue;
    }
    try {
      const u = new URL(origin);
      if (u.origin !== origin) {
        issues.push(`DAYFLOW_ALLOW_ORIGINS entry "${origin}" must not include a path or slash`);
      }
    } catch {
      issues.push(`DAYFLOW_ALLOW_ORIGINS entry "${origin}" is not a valid URL origin`);
    }
  }

  let masterKey: Buffer | null = null;
  try {
    masterKey = decodeBase64Key(v.DAYFLOW_MASTER_KEY, 'DAYFLOW_MASTER_KEY', 32);
  } catch (err) {
    issues.push(err instanceof Error ? err.message : 'DAYFLOW_MASTER_KEY invalid');
  }

  let tokenHmacKey: Buffer | null = null;
  try {
    tokenHmacKey = decodeBase64Key(v.DAYFLOW_TOKEN_HMAC_KEY, 'DAYFLOW_TOKEN_HMAC_KEY', 32);
  } catch (err) {
    issues.push(err instanceof Error ? err.message : 'DAYFLOW_TOKEN_HMAC_KEY invalid');
  }

  let jwtPrivateKey: KeyObject | null = null;
  try {
    jwtPrivateKey = parseEd25519PrivateKey(v.DAYFLOW_JWT_PRIVATE_KEY, 'DAYFLOW_JWT_PRIVATE_KEY');
  } catch (err) {
    issues.push(err instanceof Error ? err.message : 'DAYFLOW_JWT_PRIVATE_KEY invalid');
  }

  // OAuth providers: all-or-nothing per provider so partial misconfiguration fails loudly.
  let google: OAuthProviderConfig['google'] = null;
  if (v.GOOGLE_CLIENT_ID || v.GOOGLE_CLIENT_SECRET) {
    if (!v.GOOGLE_CLIENT_ID || !v.GOOGLE_CLIENT_SECRET) {
      issues.push('Google OAuth requires both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET');
    } else {
      google = { clientId: v.GOOGLE_CLIENT_ID, clientSecret: v.GOOGLE_CLIENT_SECRET };
    }
  }

  let github: OAuthProviderConfig['github'] = null;
  if (v.GITHUB_CLIENT_ID || v.GITHUB_CLIENT_SECRET) {
    if (!v.GITHUB_CLIENT_ID || !v.GITHUB_CLIENT_SECRET) {
      issues.push('GitHub OAuth requires both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET');
    } else {
      github = { clientId: v.GITHUB_CLIENT_ID, clientSecret: v.GITHUB_CLIENT_SECRET };
    }
  }

  let microsoft: OAuthProviderConfig['microsoft'] = null;
  if (v.MICROSOFT_CLIENT_ID || v.MICROSOFT_CLIENT_SECRET) {
    if (!v.MICROSOFT_CLIENT_ID || !v.MICROSOFT_CLIENT_SECRET) {
      issues.push('Microsoft OAuth requires both MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET');
    } else {
      microsoft = {
        clientId: v.MICROSOFT_CLIENT_ID,
        clientSecret: v.MICROSOFT_CLIENT_SECRET,
        tenant: v.MICROSOFT_TENANT.toLowerCase(),
      };
    }
  }

  let apple: OAuthProviderConfig['apple'] = null;
  if (v.APPLE_CLIENT_ID || v.APPLE_TEAM_ID || v.APPLE_KEY_ID || v.APPLE_PRIVATE_KEY) {
    if (!v.APPLE_CLIENT_ID || !v.APPLE_TEAM_ID || !v.APPLE_KEY_ID || !v.APPLE_PRIVATE_KEY) {
      issues.push(
        'Apple OAuth requires APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID, and APPLE_PRIVATE_KEY',
      );
    } else {
      apple = {
        clientId: v.APPLE_CLIENT_ID,
        teamId: v.APPLE_TEAM_ID,
        keyId: v.APPLE_KEY_ID,
        privateKeyPem: v.APPLE_PRIVATE_KEY.includes('BEGIN PRIVATE KEY')
          ? v.APPLE_PRIVATE_KEY.replaceAll('\\n', '\n')
          : Buffer.from(v.APPLE_PRIVATE_KEY, 'base64').toString('utf8'),
      };
    }
  }

  let slack: OAuthProviderConfig['slack'] = null;
  if (v.SLACK_CLIENT_ID || v.SLACK_CLIENT_SECRET) {
    if (!v.SLACK_CLIENT_ID || !v.SLACK_CLIENT_SECRET) {
      issues.push('Slack OAuth requires both SLACK_CLIENT_ID and SLACK_CLIENT_SECRET');
    } else {
      slack = { clientId: v.SLACK_CLIENT_ID, clientSecret: v.SLACK_CLIENT_SECRET };
    }
  }

  let dropbox: OAuthProviderConfig['dropbox'] = null;
  if (v.DROPBOX_CLIENT_ID || v.DROPBOX_CLIENT_SECRET) {
    if (!v.DROPBOX_CLIENT_ID || !v.DROPBOX_CLIENT_SECRET) {
      issues.push('Dropbox OAuth requires both DROPBOX_CLIENT_ID and DROPBOX_CLIENT_SECRET');
    } else {
      dropbox = { clientId: v.DROPBOX_CLIENT_ID, clientSecret: v.DROPBOX_CLIENT_SECRET };
    }
  }

  let spotify: OAuthProviderConfig['spotify'] = null;
  if (v.SPOTIFY_CLIENT_ID || v.SPOTIFY_CLIENT_SECRET) {
    if (!v.SPOTIFY_CLIENT_ID || !v.SPOTIFY_CLIENT_SECRET) {
      issues.push('Spotify OAuth requires both SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET');
    } else {
      spotify = { clientId: v.SPOTIFY_CLIENT_ID, clientSecret: v.SPOTIFY_CLIENT_SECRET };
    }
  }

  // Optional AI assistant provider for Glance. Defaults to 'none' (client runs local engine).
  let ai: AiProviderConfig = {
    provider: 'none',
    apiKey: null,
    baseUrl: null,
    model: null,
    proModel: null,
    liveModel: null,
    ttsModel: null,
    searchGrounding: false,
  };
  if (v.DAYFLOW_AI_PROVIDER === 'anthropic') {
    if (!v.ANTHROPIC_API_KEY) {
      issues.push('DAYFLOW_AI_PROVIDER=anthropic requires ANTHROPIC_API_KEY');
    } else {
      ai = {
        provider: 'anthropic',
        apiKey: v.ANTHROPIC_API_KEY,
        baseUrl: 'https://api.anthropic.com',
        model: v.DAYFLOW_AI_MODEL || 'claude-3-5-sonnet-latest',
        proModel: v.DAYFLOW_AI_PRO_MODEL || null,
        liveModel: null,
        ttsModel: null,
        searchGrounding: false,
      };
    }
  } else if (v.DAYFLOW_AI_PROVIDER === 'gemini') {
    if (!v.GEMINI_API_KEY) {
      issues.push('DAYFLOW_AI_PROVIDER=gemini requires GEMINI_API_KEY');
    } else {
      ai = {
        provider: 'gemini',
        apiKey: v.GEMINI_API_KEY,
        baseUrl: 'https://generativelanguage.googleapis.com',
        model: v.DAYFLOW_AI_MODEL || GEMINI_MODELS.fast,
        proModel: v.DAYFLOW_AI_PRO_MODEL || GEMINI_MODELS.pro,
        liveModel: v.DAYFLOW_GEMINI_LIVE_MODEL || GEMINI_MODELS.live,
        ttsModel: v.DAYFLOW_GEMINI_TTS_MODEL || GEMINI_MODELS.tts,
        searchGrounding: v.DAYFLOW_GEMINI_SEARCH_GROUNDING === '1',
      };
    }
  } else if (v.DAYFLOW_AI_PROVIDER === 'openai') {
    if (!v.OPENAI_API_KEY) {
      issues.push('DAYFLOW_AI_PROVIDER=openai requires OPENAI_API_KEY');
    } else {
      ai = {
        provider: 'openai',
        apiKey: v.OPENAI_API_KEY,
        baseUrl: 'https://api.openai.com',
        model: v.DAYFLOW_AI_MODEL || 'gpt-4o-mini',
        proModel: v.DAYFLOW_AI_PRO_MODEL || null,
        liveModel: null,
        ttsModel: null,
        searchGrounding: false,
      };
    }
  } else if (v.DAYFLOW_AI_PROVIDER === 'ollama') {
    try {
      const parsedOllama = new URL(v.OLLAMA_BASE_URL);
      ai = {
        provider: 'ollama',
        apiKey: null,
        baseUrl: parsedOllama.origin,
        model: v.DAYFLOW_AI_MODEL || 'llama3.2',
        proModel: v.DAYFLOW_AI_PRO_MODEL || null,
        liveModel: null,
        ttsModel: null,
        searchGrounding: false,
      };
    } catch {
      issues.push('OLLAMA_BASE_URL must be a valid URL');
    }
  }

  // Optional neural TTS provider for Glance. Defaults to 'none' (client uses Web Speech API).
  let tts: TtsProviderConfig = { provider: 'none', apiKey: null, baseUrl: null, voice: '' };
  if (v.DAYFLOW_TTS_PROVIDER === 'gemini') {
    if (!v.GEMINI_API_KEY) {
      issues.push('DAYFLOW_TTS_PROVIDER=gemini requires GEMINI_API_KEY');
    } else {
      tts = {
        provider: 'gemini',
        apiKey: v.GEMINI_API_KEY,
        baseUrl: 'https://generativelanguage.googleapis.com',
        voice: v.DAYFLOW_TTS_VOICE || 'Kore',
      };
    }
  } else if (v.DAYFLOW_TTS_PROVIDER === 'openai') {
    if (!v.OPENAI_API_KEY) {
      issues.push('DAYFLOW_TTS_PROVIDER=openai requires OPENAI_API_KEY');
    } else {
      tts = {
        provider: 'openai',
        apiKey: v.OPENAI_API_KEY,
        baseUrl: 'https://api.openai.com',
        voice: v.DAYFLOW_TTS_VOICE || 'alloy',
      };
    }
  } else if (v.DAYFLOW_TTS_PROVIDER === 'elevenlabs') {
    if (!v.ELEVENLABS_API_KEY) {
      issues.push('DAYFLOW_TTS_PROVIDER=elevenlabs requires ELEVENLABS_API_KEY');
    } else {
      tts = {
        provider: 'elevenlabs',
        apiKey: v.ELEVENLABS_API_KEY,
        baseUrl: 'https://api.elevenlabs.io',
        voice: v.DAYFLOW_TTS_VOICE || 'EXAVITQu4vr4xnSDxMaL',
      };
    }
  } else if (v.DAYFLOW_TTS_PROVIDER === 'piper') {
    try {
      const parsedPiper = new URL(v.PIPER_BASE_URL);
      tts = {
        provider: 'piper',
        apiKey: null,
        baseUrl: parsedPiper.origin,
        voice: v.DAYFLOW_TTS_VOICE || 'default',
      };
    } catch {
      issues.push('PIPER_BASE_URL must be a valid URL');
    }
  }

  let messengerReportDays = 0;
  try {
    messengerReportDays = parseReportDays(v.DAYFLOW_MESSENGER_REPORT_DAYS);
  } catch (error) {
    issues.push(error instanceof Error ? error.message : 'DAYFLOW_MESSENGER_REPORT_DAYS is wrong');
  }
  const messenger = parseMessengerConfig(v, jwtPrivateKey, parseEd25519PrivateKey);
  issues.push(...messenger.issues);
  const chat = parseChatConfig(env);
  issues.push(...chat.issues);
  if (chat.config.transport === 'matrix') {
    // With less, some accounts could not read what others write.
    const isReady =
      v.DAYFLOW_MESSENGER_ENABLED === '1' &&
      v.DAYFLOW_MESSENGER_ACCOUNTS === 'everyone' &&
      v.DAYFLOW_MATRIX_OPEN_DIRECTORY === '1' &&
      v.DAYFLOW_MATRIX_PLAINTEXT === '1';
    if (!isReady) {
      issues.push(
        'DAYFLOW_CHAT_TRANSPORT=matrix needs DAYFLOW_MESSENGER_ENABLED=1, DAYFLOW_MESSENGER_ACCOUNTS=everyone, DAYFLOW_MATRIX_OPEN_DIRECTORY=1 and DAYFLOW_MATRIX_PLAINTEXT=1',
      );
    }
  }

  if (issues.length > 0 || !masterKey || !tokenHmacKey || !jwtPrivateKey) {
    throw new ConfigError(issues);
  }

  const secretValues: string[] = [
    v.DAYFLOW_MASTER_KEY,
    v.DAYFLOW_TOKEN_HMAC_KEY,
    v.DAYFLOW_JWT_PRIVATE_KEY,
    ...messenger.secrets,
    ...chat.secrets,
  ];
  for (const maybeSecret of [
    extractUrlPassword(v.DATABASE_URL),
    v.DATABASE_MIGRATE_URL ? extractUrlPassword(v.DATABASE_MIGRATE_URL) : null,
    extractUrlPassword(v.REDIS_URL),
    extractUrlPassword(v.SMTP_URL),
    google?.clientSecret ?? null,
    github?.clientSecret ?? null,
    microsoft?.clientSecret ?? null,
    apple?.privateKeyPem ?? null,
    slack?.clientSecret ?? null,
    dropbox?.clientSecret ?? null,
    spotify?.clientSecret ?? null,
    ai.apiKey,
    tts.apiKey,
    v.DAYFLOW_ADMIN_PASSWORD,
  ]) {
    if (maybeSecret && maybeSecret.length >= 6) {
      secretValues.push(maybeSecret);
    }
  }

  return {
    bind: v.DAYFLOW_RELAY_BIND,
    port: v.DAYFLOW_RELAY_PORT,
    isLocalOnlyBind: isLocalOnlyBind(v.DAYFLOW_RELAY_BIND),
    publicUrl: v.DAYFLOW_PUBLIC_URL,
    webOrigin: new URL(v.DAYFLOW_WEB_ORIGIN).origin,
    webAppLandingPath: v.DAYFLOW_LEGACY_ALPHA === '1' ? '/alpha/index.html' : '/',
    allowOrigins,
    trustProxy: v.DAYFLOW_TRUST_PROXY,
    syncQuotaBytes: v.DAYFLOW_SYNC_QUOTA_MB * 1024 * 1024,
    logLevel: v.LOG_LEVEL,
    databaseUrl: v.DATABASE_URL,
    databaseMigrateUrl: v.DATABASE_MIGRATE_URL || null,
    redisUrl: v.REDIS_URL,
    smtpUrl: v.SMTP_URL,
    smtpFrom: v.SMTP_FROM,
    emailAuthEnabled: v.DAYFLOW_EMAIL_AUTH_ENABLED === '1',
    testAdminEmail: v.DAYFLOW_TEST_ADMIN_EMAIL.toLowerCase() || null,
    testAdminName: v.DAYFLOW_TEST_ADMIN_NAME,
    adminUsername: v.DAYFLOW_ADMIN_USERNAME,
    adminPassword: v.DAYFLOW_ADMIN_PASSWORD,
    webInternalUrl: new URL(v.DAYFLOW_WEB_INTERNAL_URL).origin,
    masterKey,
    tokenHmacKey,
    jwtPrivateKey,
    oauth: { google, github, microsoft, apple, slack, dropbox, spotify },
    ai,
    tts,
    messengerReportDays,
    messenger: messenger.config,
    chat: chat.config,
    secretValuesForRedaction: [...new Set(secretValues)],
  };
}
