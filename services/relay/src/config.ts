import { createPrivateKey, type KeyObject } from 'node:crypto';
import { z } from 'zod';

export interface OAuthProviderConfig {
  readonly google: { readonly clientId: string; readonly clientSecret: string } | null;
  readonly github: { readonly clientId: string; readonly clientSecret: string } | null;
  readonly apple: {
    readonly clientId: string;
    readonly teamId: string;
    readonly keyId: string;
    readonly privateKeyPem: string;
  } | null;
}

export interface RelayConfig {
  readonly bind: string;
  readonly port: number;
  readonly isLocalOnlyBind: boolean;
  readonly publicUrl: string;
  readonly webOrigin: string;
  readonly allowOrigins: readonly string[];
  readonly trustProxy: number;
  readonly logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  readonly databaseUrl: string;
  readonly databaseMigrateUrl: string | null;
  readonly redisUrl: string;
  readonly smtpUrl: string;
  readonly smtpFrom: string;
  readonly masterKey: Buffer;
  readonly tokenHmacKey: Buffer;
  readonly jwtPrivateKey: KeyObject;
  readonly oauth: OAuthProviderConfig;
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

function parseEd25519PrivateKey(raw: string): KeyObject {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('WIDGETHUB_JWT_PRIVATE_KEY is required');
  }
  const pem = trimmed.includes('BEGIN PRIVATE KEY')
    ? trimmed.replaceAll('\\n', '\n')
    : Buffer.from(trimmed, 'base64').toString('utf8');
  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new Error(
      'WIDGETHUB_JWT_PRIVATE_KEY must be a valid PKCS8 PEM (raw or base64-encoded) Ed25519 private key',
    );
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(
      `WIDGETHUB_JWT_PRIVATE_KEY must be Ed25519 (got ${key.asymmetricKeyType ?? 'unknown'})`,
    );
  }
  return key;
}

export function isLocalOnlyBind(bind: string): boolean {
  const normalized = bind.trim().toLowerCase();
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === 'localhost';
}

const rawEnvSchema = z.object({
  WIDGETHUB_RELAY_BIND: z.string().trim().min(1).default('127.0.0.1'),
  WIDGETHUB_RELAY_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  WIDGETHUB_PUBLIC_URL: z.string().trim().url().default('http://127.0.0.1:8787'),
  WIDGETHUB_WEB_ORIGIN: z.string().trim().url().default('http://127.0.0.1:5173'),
  WIDGETHUB_ALLOW_ORIGINS: z
    .string()
    .trim()
    .min(1, 'WIDGETHUB_ALLOW_ORIGINS is required (comma-separated origins)'),
  WIDGETHUB_TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL is required'),
  DATABASE_MIGRATE_URL: z.string().trim().optional(),
  REDIS_URL: z.string().trim().min(1, 'REDIS_URL is required'),
  SMTP_URL: z.string().trim().min(1, 'SMTP_URL is required'),
  SMTP_FROM: z.string().trim().min(3, 'SMTP_FROM is required'),
  WIDGETHUB_MASTER_KEY: z.string().trim().min(1, 'WIDGETHUB_MASTER_KEY is required'),
  WIDGETHUB_TOKEN_HMAC_KEY: z.string().trim().min(1, 'WIDGETHUB_TOKEN_HMAC_KEY is required'),
  WIDGETHUB_JWT_PRIVATE_KEY: z.string().trim().min(1, 'WIDGETHUB_JWT_PRIVATE_KEY is required'),
  GOOGLE_CLIENT_ID: z.string().trim().optional(),
  GOOGLE_CLIENT_SECRET: z.string().trim().optional(),
  GITHUB_CLIENT_ID: z.string().trim().optional(),
  GITHUB_CLIENT_SECRET: z.string().trim().optional(),
  APPLE_CLIENT_ID: z.string().trim().optional(),
  APPLE_TEAM_ID: z.string().trim().optional(),
  APPLE_KEY_ID: z.string().trim().optional(),
  APPLE_PRIVATE_KEY: z.string().trim().optional(),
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

  const allowOrigins = v.WIDGETHUB_ALLOW_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowOrigins.length === 0) {
    issues.push('WIDGETHUB_ALLOW_ORIGINS must include at least one valid origin');
  }
  for (const origin of allowOrigins) {
    if (origin === '*') {
      issues.push('WIDGETHUB_ALLOW_ORIGINS must never be wildcard "*" when credentials are used');
      continue;
    }
    try {
      const u = new URL(origin);
      if (u.origin !== origin) {
        issues.push(`WIDGETHUB_ALLOW_ORIGINS entry "${origin}" must not include a path or slash`);
      }
    } catch {
      issues.push(`WIDGETHUB_ALLOW_ORIGINS entry "${origin}" is not a valid URL origin`);
    }
  }

  let masterKey: Buffer | null = null;
  try {
    masterKey = decodeBase64Key(v.WIDGETHUB_MASTER_KEY, 'WIDGETHUB_MASTER_KEY', 32);
  } catch (err) {
    issues.push(err instanceof Error ? err.message : 'WIDGETHUB_MASTER_KEY invalid');
  }

  let tokenHmacKey: Buffer | null = null;
  try {
    tokenHmacKey = decodeBase64Key(v.WIDGETHUB_TOKEN_HMAC_KEY, 'WIDGETHUB_TOKEN_HMAC_KEY', 32);
  } catch (err) {
    issues.push(err instanceof Error ? err.message : 'WIDGETHUB_TOKEN_HMAC_KEY invalid');
  }

  let jwtPrivateKey: KeyObject | null = null;
  try {
    jwtPrivateKey = parseEd25519PrivateKey(v.WIDGETHUB_JWT_PRIVATE_KEY);
  } catch (err) {
    issues.push(err instanceof Error ? err.message : 'WIDGETHUB_JWT_PRIVATE_KEY invalid');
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

  if (issues.length > 0 || !masterKey || !tokenHmacKey || !jwtPrivateKey) {
    throw new ConfigError(issues);
  }

  const secretValues: string[] = [
    v.WIDGETHUB_MASTER_KEY,
    v.WIDGETHUB_TOKEN_HMAC_KEY,
    v.WIDGETHUB_JWT_PRIVATE_KEY,
  ];
  for (const maybeSecret of [
    extractUrlPassword(v.DATABASE_URL),
    v.DATABASE_MIGRATE_URL ? extractUrlPassword(v.DATABASE_MIGRATE_URL) : null,
    extractUrlPassword(v.REDIS_URL),
    extractUrlPassword(v.SMTP_URL),
    google?.clientSecret ?? null,
    github?.clientSecret ?? null,
    apple?.privateKeyPem ?? null,
  ]) {
    if (maybeSecret && maybeSecret.length >= 6) {
      secretValues.push(maybeSecret);
    }
  }

  return {
    bind: v.WIDGETHUB_RELAY_BIND,
    port: v.WIDGETHUB_RELAY_PORT,
    isLocalOnlyBind: isLocalOnlyBind(v.WIDGETHUB_RELAY_BIND),
    publicUrl: v.WIDGETHUB_PUBLIC_URL,
    webOrigin: new URL(v.WIDGETHUB_WEB_ORIGIN).origin,
    allowOrigins,
    trustProxy: v.WIDGETHUB_TRUST_PROXY,
    logLevel: v.LOG_LEVEL,
    databaseUrl: v.DATABASE_URL,
    databaseMigrateUrl: v.DATABASE_MIGRATE_URL || null,
    redisUrl: v.REDIS_URL,
    smtpUrl: v.SMTP_URL,
    smtpFrom: v.SMTP_FROM,
    masterKey,
    tokenHmacKey,
    jwtPrivateKey,
    oauth: { google, github, apple },
    secretValuesForRedaction: [...new Set(secretValues)],
  };
}
