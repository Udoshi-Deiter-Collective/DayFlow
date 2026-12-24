import { generateKeyPairSync, randomBytes } from 'node:crypto';

export function makeValidTestEnv(
  overrides: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return {
    DAYFLOW_RELAY_BIND: '127.0.0.1',
    DAYFLOW_RELAY_PORT: '8787',
    DAYFLOW_PUBLIC_URL: 'http://127.0.0.1:8787',
    DAYFLOW_WEB_ORIGIN: 'http://127.0.0.1:5173',
    DAYFLOW_ALLOW_ORIGINS: 'http://127.0.0.1:5173,http://127.0.0.1:4173',
    DAYFLOW_TRUST_PROXY: '0',
    LOG_LEVEL: 'silent',
    DATABASE_URL: 'postgres://dayflow_app:app-secret-pass@127.0.0.1:5432/dayflow',
    REDIS_URL: 'redis://127.0.0.1:6379',
    SMTP_URL: 'smtp://127.0.0.1:1025',
    SMTP_FROM: 'DayFlow <no-reply@dayflow.local>',
    DAYFLOW_MASTER_KEY: randomBytes(32).toString('base64'),
    DAYFLOW_TOKEN_HMAC_KEY: randomBytes(32).toString('base64'),
    DAYFLOW_JWT_PRIVATE_KEY: Buffer.from(pem, 'utf8').toString('base64'),
    ...overrides,
  };
}

/** `makeValidTestEnv` with the messenger switched on and completely configured. */
export function makeMessengerTestEnv(
  overrides: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return makeValidTestEnv({
    DAYFLOW_MESSENGER_ENABLED: '1',
    DAYFLOW_MATRIX_SERVER_NAME: 'localhost',
    DAYFLOW_MATRIX_PUBLIC_URL: 'http://127.0.0.1:8008',
    DAYFLOW_MATRIX_INTERNAL_URL: 'http://127.0.0.1:8008',
    DAYFLOW_MATRIX_JWT_PRIVATE_KEY: Buffer.from(pem, 'utf8').toString('base64'),
    DAYFLOW_MATRIX_POLICY_SECRET: randomBytes(32).toString('base64url'),
    ...overrides,
  });
}
