import { generateKeyPairSync, randomBytes } from 'node:crypto';

export function makeValidTestEnv(
  overrides: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return {
    WIDGETHUB_RELAY_BIND: '127.0.0.1',
    WIDGETHUB_RELAY_PORT: '8787',
    WIDGETHUB_PUBLIC_URL: 'http://127.0.0.1:8787',
    WIDGETHUB_WEB_ORIGIN: 'http://127.0.0.1:5173',
    WIDGETHUB_ALLOW_ORIGINS: 'http://127.0.0.1:5173,http://127.0.0.1:4173',
    WIDGETHUB_TRUST_PROXY: '0',
    LOG_LEVEL: 'silent',
    DATABASE_URL: 'postgres://widgethub_app:app-secret-pass@127.0.0.1:5432/widgethub',
    REDIS_URL: 'redis://127.0.0.1:6379',
    SMTP_URL: 'smtp://127.0.0.1:1025',
    SMTP_FROM: 'WidgetHub <no-reply@widgethub.local>',
    WIDGETHUB_MASTER_KEY: randomBytes(32).toString('base64'),
    WIDGETHUB_TOKEN_HMAC_KEY: randomBytes(32).toString('base64'),
    WIDGETHUB_JWT_PRIVATE_KEY: Buffer.from(pem, 'utf8').toString('base64'),
    ...overrides,
  };
}
