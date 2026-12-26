import { fileURLToPath } from 'node:url';
import { createChatStore } from './chat/store.js';
import { loadConfig } from './config.js';
import { createPostgresAdminRepository } from './db/admin-repository.js';
import { checkDbHealth, createDbPool } from './db/pool.js';
import { createPostgresRepository } from './db/repository.js';
import { createPostgresSyncStore } from './db/sync-store.js';
import { createSmtpMailer } from './mail/mailer.js';
import { createPostgresLifecycleStore } from './messenger/lifecycle-store.js';
import { createPostgresOpenDirectory } from './messenger/open-directory.js';
import { createPostgresResetStore } from './messenger/postgres-reset-store.js';
import { createPostgresSafetyStore } from './messenger/postgres-safety-store.js';
import { createPostgresMessengerStore } from './messenger/postgres-store.js';
import { createPostgresPushStore } from './messenger/push-store.js';
import { createPostgresReportStore } from './messenger/report-store.js';
import { checkRedisHealth, createRedisClient } from './redis/client.js';
import { createRedisPresenceStore } from './redis/presence.js';
import { createRedisChallengeStore } from './redis/stores.js';
import { buildServer } from './server.js';

export type { OAuthTransport, VerifiedOAuthProfile } from './auth/oauth.js';
export { ConfigError, isLocalOnlyBind, loadConfig, type RelayConfig } from './config.js';
export {
  constantTimeEqualHex,
  decryptSecret,
  encryptSecret,
  generateDek,
  hmacDigest,
  unwrapDek,
  wrapDek,
} from './crypto/envelope.js';
export {
  ACCESS_TOKEN_TTL_SECONDS,
  type AccessTokenClaims,
  type DeviceApprovalStatus,
  formatCode6,
  generateOpaqueToken,
  generateOtp6,
  normalizeCode6,
  REFRESH_TOKEN_TTL_SECONDS,
  signAccessToken,
  verifyAccessToken,
} from './crypto/tokens.js';
export {
  buildOtpAuthUri,
  computeTotpAtStep,
  generateRecoveryCodes,
  generateTotpSecret,
  normalizeRecoveryCode,
  verifyTotpCode,
} from './crypto/totp.js';
export { newUlid } from './crypto/ulid.js';
export {
  type AdminRepository,
  createMemoryAdminRepository,
  createPostgresAdminRepository,
  DEFAULT_SYSTEM_SETTINGS,
  type RuntimeSystemSettings,
} from './db/admin-repository.js';
export { type MigrationResult, runMigrations } from './db/migrate.js';
export { checkDbHealth, createDbPool, withAccountTx } from './db/pool.js';
export {
  createMemoryRelayStore,
  createMemoryRepository,
  createPostgresRepository,
  DEFAULT_TUNING_CODE,
  type RelayRepository,
} from './db/repository.js';
export { createMemorySyncStore, createPostgresSyncStore, type SyncStore } from './db/sync-store.js';
export { createLoggerOptions, createRedactingStream, REDACT_PATHS } from './logger.js';
export {
  createMemoryMailer,
  createSmtpMailer,
  type Mailer,
  type MemoryMailer,
} from './mail/mailer.js';
export { checkRedisHealth, createRedisClient } from './redis/client.js';
export {
  type ChallengeStore,
  createMemoryChallengeStore,
  createRedisChallengeStore,
} from './redis/stores.js';
export { isValidTuningCode } from './routes/preferences.js';
export { type BuildServerOptions, buildServer } from './server.js';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const pool = createDbPool(config.databaseUrl);
  const redis = createRedisClient(config.redisUrl);
  await redis.connect();

  const app = await buildServer({
    config,
    checkDb: () => checkDbHealth(pool),
    checkRedis: () => checkRedisHealth(redis),
    repo: createPostgresRepository(pool),
    adminRepo: createPostgresAdminRepository(pool),
    syncStore: createPostgresSyncStore(pool, config.syncQuotaBytes),
    challenges: createRedisChallengeStore(redis),
    presence: createRedisPresenceStore(redis),
    mailer: createSmtpMailer(config.smtpUrl, config.smtpFrom),
    rateLimitRedis: redis,
    enableTelemetryTimers: true,
    lifecycleStore: createPostgresLifecycleStore(pool),
    chatStore: createChatStore(pool, { isMatrixOn: config.chat.transport === 'matrix' }),
    ...(config.messenger
      ? {
          messengerStore: createPostgresMessengerStore(pool),
          openDirectory: createPostgresOpenDirectory(pool),
          safetyStore: createPostgresSafetyStore(pool, config.messenger.safety),
          reportStore: createPostgresReportStore(pool, config.messenger.safety),
          resetStore: createPostgresResetStore(pool),
          pushStore: createPostgresPushStore(pool),
        }
      : {}),
    enableMessengerWorker: true,
  });

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'Shutting down DayFlow relay');
    await app.close();
    await redis.quit();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: config.bind, port: config.port });
  app.log.info(
    { bind: config.bind, port: config.port, localOnly: config.isLocalOnlyBind },
    'DayFlow relay listening',
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
