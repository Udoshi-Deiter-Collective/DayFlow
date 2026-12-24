import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { createAiCredentialManager } from './admin/ai-store.js';
import { type AdminContext, registerAdminAuthRoutes } from './admin/auth.js';
import { createOAuthCredentialManager } from './admin/oauth-store.js';
import { registerAdminRoutes } from './admin/routes.js';
import {
  attachTelemetryHooks,
  registerTelemetryIngestRoutes,
  TelemetryHub,
} from './admin/telemetry.js';
import type { ProposalDispatcher } from './assistant/proposals.js';
import { registerEmailAndSessionRoutes } from './auth/email.js';
import { type OAuthTransport, registerOAuthRoutes } from './auth/oauth.js';
import { registerPasskeyRoutes } from './auth/passkey.js';
import type { AuthContext } from './auth/sessions.js';
import { registerTotpRoutes } from './auth/totp.js';
import type { RelayConfig } from './config.js';
import { type AdminRepository, createMemoryAdminRepository } from './db/admin-repository.js';
import {
  createMemoryRelayStore,
  createMemoryRepository,
  type RelayRepository,
} from './db/repository.js';
import { createMemorySyncStore, type SyncStore } from './db/sync-store.js';
import { createLoggerOptions } from './logger.js';
import { createMemoryMailer, type Mailer } from './mail/mailer.js';
import { createMatrixClient, type MatrixFetch } from './messenger/matrix-client.js';
import { createMemoryMessengerStore } from './messenger/memory-store.js';
import { registerMessengerPolicyRoute } from './messenger/policy-route.js';
import { createRevocationWorker } from './messenger/revocation-worker.js';
import { registerMessengerRoutes } from './messenger/routes.js';
import { createMessengerService, type MessengerService } from './messenger/service.js';
import type { MessengerStore } from './messenger/store.js';
import { type ChallengeStore, createMemoryChallengeStore } from './redis/stores.js';
import { registerAccountRoutes } from './routes/account.js';
import { type AssistantFetch, registerAssistantRoutes } from './routes/assistant.js';
import { type CanvasFetch, registerCanvasRoutes } from './routes/canvas.js';
import { registerDeviceRoutes } from './routes/devices.js';
import type { DropboxFetch } from './routes/dropbox-recent.js';
import { registerDropboxWorkspaceRoutes } from './routes/dropbox-workspace.js';
import {
  type GithubWorkspaceFetch,
  registerGithubWorkspaceRoutes,
} from './routes/github-workspace.js';
import {
  type GoogleWorkspaceFetch,
  registerGoogleWorkspaceRoutes,
} from './routes/google-workspace.js';
import { registerHealthRoutes } from './routes/health.js';
import { type IcsFetch, registerIcsProxyRoutes } from './routes/ics-proxy.js';
import { type ImapMailTransport, registerImapMailRoutes } from './routes/imap-mail.js';
import {
  type MicrosoftWorkspaceFetch,
  registerMicrosoftWorkspaceRoutes,
} from './routes/microsoft-workspace.js';
import { registerPreferencesRoutes } from './routes/preferences.js';
import { registerSlackRoutes, type SlackFetch } from './routes/slack.js';
import type { SpotifyFetch } from './routes/spotify-client.js';
import { registerSpotifyWorkspaceRoutes } from './routes/spotify-workspace.js';
import { registerSyncRoutes } from './routes/sync.js';

export interface BuildServerOptions {
  readonly config: RelayConfig;
  readonly checkDb: () => Promise<boolean>;
  readonly checkRedis: () => Promise<boolean>;
  readonly repo?: RelayRepository;
  readonly adminRepo?: AdminRepository;
  readonly syncStore?: SyncStore;
  readonly challenges?: ChallengeStore;
  readonly mailer?: Mailer;
  readonly oauthTransport?: OAuthTransport;
  readonly assistantFetch?: AssistantFetch;
  readonly proposalDispatcher?: ProposalDispatcher;
  readonly googleWorkspaceFetch?: GoogleWorkspaceFetch;
  readonly microsoftWorkspaceFetch?: MicrosoftWorkspaceFetch;
  readonly canvasFetch?: CanvasFetch;
  readonly slackFetch?: SlackFetch;
  readonly githubWorkspaceFetch?: GithubWorkspaceFetch;
  readonly dropboxFetch?: DropboxFetch;
  readonly spotifyFetch?: SpotifyFetch;
  readonly icsFetch?: IcsFetch;
  readonly imapMailTransport?: ImapMailTransport;
  readonly internalFetch?: typeof fetch;
  readonly rateLimitRedis?: Redis;
  readonly enableTelemetryTimers?: boolean;
  readonly logDestination?: NodeJS.WritableStream;
  readonly messengerStore?: MessengerStore;
  readonly matrixFetch?: MatrixFetch;
  readonly enableMessengerWorker?: boolean;
}

export async function buildServer(options: BuildServerOptions): Promise<FastifyInstance> {
  const baseEnvOAuth = { ...options.config.oauth };
  const config: RelayConfig = {
    ...options.config,
    oauth: { ...options.config.oauth },
  };

  const app = Fastify({
    trustProxy:
      config.trustProxy > 0 ? (_address: string, hop: number) => hop <= config.trustProxy : false,
    bodyLimit: 64 * 1024, // 64 KB ceiling for auth/user JSON endpoints
    logger: createLoggerOptions({
      level: config.logLevel,
      secrets: config.secretValuesForRedaction,
      ...(options.logDestination ? { destination: options.logDestination } : {}),
    }),
  });

  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-site' },
    hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: true },
  });

  const allowedSet = new Set(config.allowOrigins);
  await app.register(fastifyCors, {
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Admin-Session', 'X-DayFlow-Internal'],
    origin(origin, cb) {
      // Allow non-browser callers (curl, healthchecks) with no Origin header.
      if (!origin) return cb(null, true);
      if (allowedSet.has(origin)) return cb(null, true);
      return cb(null, false);
    },
  });

  await app.register(fastifyCookie);

  await app.register(fastifyRateLimit, {
    max: 120,
    timeWindow: '1 minute',
    ...(options.rateLimitRedis ? { redis: options.rateLimitRedis } : {}),
    errorResponseBuilder(_req, context) {
      // Thrown by the plugin, so the error handler below needs the status on it.
      return Object.assign(new Error('Too many requests. Please wait before trying again.'), {
        statusCode: 429,
        code: 'RATE_LIMITED',
        retryAfterSeconds: Math.ceil(context.ttl / 1000),
      });
    },
  });

  app.setErrorHandler((error, request, reply) => {
    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'Unhandled relay error');
      return reply.code(500).send({
        error: {
          code: 'INTERNAL_ERROR',
          message: 'An unexpected error occurred.',
        },
      });
    }
    const { code, retryAfterSeconds } = error as { code?: string; retryAfterSeconds?: number };
    return reply.code(statusCode).send({
      error: {
        code: code ?? 'BAD_REQUEST',
        message: error instanceof Error ? error.message : 'Request failed.',
        ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
      },
    });
  });

  const sharedMemoryStore =
    !options.repo || !options.adminRepo ? createMemoryRelayStore() : undefined;
  const repo = options.repo ?? createMemoryRepository(sharedMemoryStore);
  const adminRepo = options.adminRepo ?? createMemoryAdminRepository(sharedMemoryStore);
  const challenges = options.challenges ?? createMemoryChallengeStore();
  const baseEnvAi = { ...config.ai };
  const baseEnvTts = { ...config.tts };
  const oauthManager = createOAuthCredentialManager({
    config,
    baseEnvOAuth,
    adminRepo,
  });
  await oauthManager.hydrate();
  const aiManager = createAiCredentialManager({
    config,
    baseEnvAi,
    baseEnvTts,
    adminRepo,
  });
  await aiManager.hydrate();

  const telemetry = new TelemetryHub({
    config,
    adminRepo,
    checkDb: options.checkDb,
    checkRedis: options.checkRedis,
    ...(options.rateLimitRedis ? { redis: options.rateLimitRedis } : {}),
    enableBackgroundTimers: options.enableTelemetryTimers ?? false,
  });

  attachTelemetryHooks(app, config, telemetry, adminRepo);
  app.addHook('onClose', async () => {
    await telemetry.stop();
  });

  let messenger: MessengerService | null = null;
  if (config.messenger) {
    const store =
      options.messengerStore ??
      createMemoryMessengerStore(sharedMemoryStore ? { relay: sharedMemoryStore } : {});
    const matrix = createMatrixClient({
      config: config.messenger,
      fetch: options.matrixFetch ?? fetch,
      now: Date.now,
    });
    const worker = createRevocationWorker({ store, matrix, log: app.log });
    messenger = createMessengerService({
      repo,
      store,
      matrix,
      worker,
      log: app.log,
      now: Date.now,
    });
    if (options.enableMessengerWorker) worker.start();
    app.addHook('onClose', () => worker.stop());
  }

  const authCtx: AuthContext = {
    config,
    repo,
    challenges,
    mailer: options.mailer ?? createMemoryMailer(),
    adminRepo,
    telemetry,
    ...(messenger ? { messenger } : {}),
  };

  const adminCtx: AdminContext = {
    config,
    adminRepo,
    challenges,
    telemetry,
    ...(messenger ? { messenger } : {}),
  };

  registerHealthRoutes(app, {
    config,
    checkDb: options.checkDb,
    checkRedis: options.checkRedis,
    telemetry,
  });
  registerTelemetryIngestRoutes(app, config, telemetry, adminRepo);
  registerAdminAuthRoutes(app, adminCtx);
  registerAdminRoutes(app, {
    ...adminCtx,
    oauthManager,
    aiManager,
    ...(options.assistantFetch ? { assistantFetch: options.assistantFetch } : {}),
    ...(options.rateLimitRedis ? { redis: options.rateLimitRedis } : {}),
    ...(options.internalFetch ? { internalFetch: options.internalFetch } : {}),
  });
  registerEmailAndSessionRoutes(app, authCtx);
  registerPasskeyRoutes(app, authCtx);
  registerTotpRoutes(app, authCtx);
  registerOAuthRoutes(app, authCtx, options.oauthTransport);
  registerDeviceRoutes(app, authCtx);
  registerAccountRoutes(app, authCtx);
  registerPreferencesRoutes(app, authCtx);
  registerAssistantRoutes(app, authCtx, options.assistantFetch, options.proposalDispatcher);
  registerGoogleWorkspaceRoutes(app, authCtx, options.googleWorkspaceFetch);
  registerMicrosoftWorkspaceRoutes(app, authCtx, options.microsoftWorkspaceFetch);
  registerCanvasRoutes(app, authCtx, options.canvasFetch);
  registerSlackRoutes(app, authCtx, options.slackFetch);
  registerGithubWorkspaceRoutes(app, authCtx, options.githubWorkspaceFetch);
  registerDropboxWorkspaceRoutes(app, authCtx, options.dropboxFetch);
  registerSpotifyWorkspaceRoutes(app, authCtx, options.spotifyFetch);
  registerIcsProxyRoutes(app, authCtx, options.icsFetch);
  registerImapMailRoutes(app, authCtx, options.imapMailTransport);
  registerSyncRoutes(
    app,
    authCtx,
    options.syncStore ?? createMemorySyncStore(config.syncQuotaBytes),
  );
  registerMessengerRoutes(
    app,
    authCtx,
    config.messenger && messenger ? { config: config.messenger, service: messenger } : null,
  );
  registerMessengerPolicyRoute(app, config.messenger?.policySecret ?? null);

  return app;
}
