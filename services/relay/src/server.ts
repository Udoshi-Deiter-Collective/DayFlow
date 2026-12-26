import { createHmac } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, LogController } from 'fastify';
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
import { registerStepUpRoutes } from './auth/step-up-routes.js';
import { registerTotpRoutes } from './auth/totp.js';
import { joinMatrixRoom } from './chat/join.js';
import { registerChatRoutes } from './chat/routes.js';
import type { ChatStore } from './chat/store.js';
import type { RelayConfig } from './config.js';
import { type AdminRepository, createMemoryAdminRepository } from './db/admin-repository.js';
import {
  createMemoryRelayStore,
  createMemoryRepository,
  type MemoryRelayStore,
  type RelayRepository,
} from './db/repository.js';
import { createMemorySyncStore, type SyncStore } from './db/sync-store.js';
import { createLoggerOptions } from './logger.js';
import { createMemoryMailer, type Mailer } from './mail/mailer.js';
import { registerMessengerAdminRoutes } from './messenger/admin-routes.js';
import { registerMessengerCallRoutes } from './messenger/call-routes.js';
import { type Calls, createCalls } from './messenger/calls.js';
import { chatRoomGate } from './messenger/chat-rooms.js';
import type { SafetySettings } from './messenger/config.js';
import { isOnFor } from './messenger/config.js';
import { registerMessengerContactRoutes } from './messenger/contact-routes.js';
import { createRefreshWarnings, registerMessengerDeviceRoutes } from './messenger/device-routes.js';
import { createErasureWorker } from './messenger/erasure-worker.js';
import { createMessengerExport } from './messenger/export.js';
import { isUnrecordedPath } from './messenger/http.js';
import { registerMessengerIdentityCheckRoutes } from './messenger/identity-check-routes.js';
import { createMemoryLifecycleStore, type LifecycleStore } from './messenger/lifecycle-store.js';
import { createLiveKit } from './messenger/livekit.js';
import {
  createMatrixClient,
  type MatrixClient,
  type MatrixFetch,
} from './messenger/matrix-client.js';
import { createMemoryResetStore } from './messenger/memory-reset-store.js';
import { createMemorySafetyStore } from './messenger/memory-safety-store.js';
import {
  createMemoryMessengerState,
  createMemoryMessengerStore,
} from './messenger/memory-store.js';
import { registerMessengerNameRoute } from './messenger/name-routes.js';
import {
  createMemoryOpenDirectory,
  type OpenDirectory,
  openPolicyFacts,
} from './messenger/open-directory.js';
import { ruleTable } from './messenger/pair-rules.js';
import { registerMessengerPeopleRoutes } from './messenger/people-routes.js';
import { registerMessengerPolicyRoute } from './messenger/policy-route.js';
import { registerMessengerPushRoutes } from './messenger/push-routes.js';
import { createMemoryPushStore, type PushStore } from './messenger/push-store.js';
import { createReportPurge } from './messenger/report-purge.js';
import { registerMessengerReportRoute } from './messenger/report-routes.js';
import { createMemoryReportStore, type ReportStore } from './messenger/report-store.js';
import type { ResetStore } from './messenger/reset-store.js';
import { registerMessengerResetWaitRoutes } from './messenger/reset-wait-routes.js';
import { createRevocationWorker } from './messenger/revocation-worker.js';
import { createRoomWorker, type RoomWorker } from './messenger/room-worker.js';
import { registerMessengerRoutes } from './messenger/routes.js';
import type { SafetyStore } from './messenger/safety-store.js';
import {
  createSecurityNoticeWorker,
  type SecurityNoticeWorker,
} from './messenger/security-notice-worker.js';
import { createMessengerService, type MessengerService } from './messenger/service.js';
import type { MessengerStore } from './messenger/store.js';
import type { PushFetch } from './messenger/web-push.js';
import { createMemoryPresenceStore, type PresenceStore } from './redis/presence.js';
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
  /** Give all three stores or none: they share data, such as who has which Matrix name. */
  readonly messengerStore?: MessengerStore;
  /** Needed with the open directory on, when the stores are given. */
  readonly openDirectory?: OpenDirectory;
  readonly safetyStore?: SafetyStore;
  readonly reportStore?: ReportStore;
  /** Give it together with the other three, or none of the four. */
  readonly resetStore?: ResetStore;
  readonly pushStore?: PushStore;
  readonly pushFetch?: PushFetch;
  readonly matrixFetch?: MatrixFetch;
  readonly livekitFetch?: typeof fetch;
  /** Export, erasure and counts. With the messenger off it still serves exports. */
  readonly lifecycleStore?: LifecycleStore;
  /** Who is online. In memory when not given, which is right for one relay only. */
  readonly presence?: PresenceStore;
  readonly enableMessengerWorker?: boolean;
  /** Chat, presence, files and calls for every account. Without it there is none. */
  readonly chatStore?: ChatStore;
}

/** The given stores, or memory ones that share their data, so that a review ends sessions. */
function messengerStores(
  { messengerStore, safetyStore, reportStore, resetStore, openDirectory }: BuildServerOptions,
  settings: SafetySettings,
  relay: MemoryRelayStore | undefined,
  admin: AdminRepository,
): {
  readonly store: MessengerStore;
  readonly safetyStore: SafetyStore;
  readonly reports: ReportStore;
  readonly reset: ResetStore;
  readonly directory: OpenDirectory | null;
} {
  if (messengerStore && safetyStore && reportStore && resetStore) {
    const directory = openDirectory ?? null;
    return {
      store: messengerStore,
      safetyStore,
      reports: reportStore,
      reset: resetStore,
      directory,
    };
  }
  if (messengerStore || safetyStore || reportStore || resetStore) {
    throw new Error(
      'messengerStore, safetyStore, reportStore and resetStore must be given together',
    );
  }
  const state = createMemoryMessengerState();
  return {
    directory:
      openDirectory ??
      createMemoryOpenDirectory({ relay: relay ?? createMemoryRelayStore(), state }),
    // Without the accounts it knows nobody, and so allows nobody.
    reset: createMemoryResetStore({ relay: relay ?? createMemoryRelayStore(), state, admin }),
    store: createMemoryMessengerStore({ state, ...(relay ? { relay } : {}) }),
    // Without the accounts it knows nobody, and so allows nobody.
    safetyStore: createMemorySafetyStore({
      relay: relay ?? createMemoryRelayStore(),
      messenger: state,
      settings,
    }),
    reports: createMemoryReportStore({ state, settings }),
  };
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
    ...(config.messenger
      ? {
          logController: new LogController({
            disableRequestLogging: ({ url }) => isUnrecordedPath(url),
          }),
        }
      : {}),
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

  const mailer = options.mailer ?? createMemoryMailer();
  let messenger: MessengerService | null = null;
  let directory: OpenDirectory | null = null;
  let safety: SafetyStore | null = null;
  let rooms: RoomWorker | null = null;
  let reports: ReportStore | null = null;
  let matrix: MatrixClient | null = null;
  let reset: ResetStore | null = null;
  let notices: SecurityNoticeWorker | null = null;
  let calls: Calls | null = null;
  let lifecycle: LifecycleStore | null = options.lifecycleStore ?? null;
  if (config.messenger) {
    const { store, safetyStore, ...others } = messengerStores(
      options,
      config.messenger.safety,
      sharedMemoryStore,
      adminRepo,
    );
    reset = others.reset;
    if (config.messenger.openDirectory) {
      if (!others.directory) throw new Error('openDirectory must be given with the other stores');
      directory = others.directory;
    }
    const client = createMatrixClient({
      config: config.messenger,
      fetch: options.matrixFetch ?? fetch,
      now: Date.now,
    });
    matrix = client;
    const worker = createRevocationWorker({ store, matrix: client, log: app.log });
    messenger = createMessengerService({
      repo,
      store,
      // With the open directory nobody needs a profile; the account itself is checked anyway.
      safety: directory ? { getProfile: async () => ({ isAvailable: true }) } : safetyStore,
      matrix: client,
      worker,
      log: app.log,
      now: Date.now,
    });
    const roomWorker = createRoomWorker({
      store: safetyStore,
      matrix: client,
      serverName: config.messenger.serverName,
      log: app.log,
    });
    const reportPurge = createReportPurge({
      store: others.reports,
      log: app.log,
      days: config.messengerReportDays,
    });
    const lifecycleStore = lifecycle ?? createMemoryLifecycleStore({ safety: safetyStore });
    lifecycle = lifecycleStore;
    const erasureWorker = createErasureWorker({
      store: lifecycleStore,
      matrix: client,
      serverName: config.messenger.serverName,
      log: app.log,
    });
    const noticeWorker = createSecurityNoticeWorker({ store: others.reset, mailer, log: app.log });
    notices = noticeWorker;
    app.addHook('onClose', async () => {
      await Promise.all([
        worker.stop(),
        roomWorker.stop(),
        reportPurge.stop(),
        noticeWorker.stop(),
        erasureWorker.stop(),
      ]);
    });
    safety = safetyStore;
    rooms = roomWorker;
    reports = others.reports;
    // The open directory is chat's, and so are its calls. The calls here share chat's LiveKit, and
    // their rounds would put out everyone in a call that they do not know.
    const callSettings = directory ? null : (config.messenger.calls ?? null);
    if (callSettings) {
      const messengerConfig = config.messenger;
      const running = createCalls({
        serverName: messengerConfig.serverName,
        isOnFor: (accountId) => isOnFor(messengerConfig, accountId),
        store,
        safety: safetyStore,
        matrix: client,
        livekit: createLiveKit({
          settings: callSettings,
          fetch: options.livekitFetch ?? fetch,
          now: Date.now,
        }),
        rules: ruleTable(messengerConfig.safety.minorsEnabled),
        now: () => Date.now(),
        log: app.log,
      });
      calls = running;
      app.addHook('onClose', () => running.stop());
    }
    // The setting for minors may have been turned off. If this fails, so does the start: running on
    // with sessions that should have ended would be worse.
    // The open directory asks for no age band, so this would end nearly everyone's session.
    if (!directory) await safetyStore.endDisallowedSessions();
    if (options.enableMessengerWorker) {
      worker.start();
      roomWorker.start();
      reportPurge.start();
      noticeWorker.start();
      calls?.start();
      erasureWorker.start();
    }
  }

  const authCtx: AuthContext = {
    config,
    repo,
    challenges,
    mailer,
    adminRepo,
    telemetry,
    ...(lifecycle
      ? {
          messengerExport: createMessengerExport({
            store: lifecycle,
            masterKey: config.masterKey,
          }),
        }
      : {}),
    ...(messenger
      ? {
          messenger: {
            ...messenger,
            ...(reset ? { warnings: createRefreshWarnings({ reset, log: app.log }) } : {}),
          },
        }
      : {}),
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
    mailer: authCtx.mailer,
    oauthManager,
    aiManager,
    ...(options.assistantFetch ? { assistantFetch: options.assistantFetch } : {}),
    ...(options.rateLimitRedis ? { redis: options.rateLimitRedis } : {}),
    ...(options.internalFetch ? { internalFetch: options.internalFetch } : {}),
  });
  registerEmailAndSessionRoutes(app, authCtx);
  registerStepUpRoutes(app, authCtx);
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
  if (options.chatStore) {
    registerChatRoutes(app, authCtx, {
      config: config.chat,
      store: options.chatStore,
      ...(directory && matrix
        ? { joinMatrixRoom: joinMatrixRoom(directory, matrix, config.messenger?.serverName ?? '') }
        : {}),
      siteHost: new URL(config.publicUrl).hostname,
      linkKey: createHmac('sha256', config.masterKey).update('dayflow chat file links').digest(),
      ...(options.livekitFetch ? { fetch: options.livekitFetch } : {}),
      ...(options.pushFetch ? { pushFetch: options.pushFetch } : {}),
    });
  }
  registerImapMailRoutes(app, authCtx, options.imapMailTransport);
  registerSyncRoutes(
    app,
    authCtx,
    options.syncStore ?? createMemorySyncStore(config.syncQuotaBytes),
  );
  const messengerDeps =
    config.messenger && messenger && safety && rooms && reports && matrix && reset
      ? { config: config.messenger, service: messenger, safety, rooms, reports, matrix, reset }
      : null;
  registerMessengerRoutes(app, authCtx, messengerDeps, directory);
  registerMessengerCallRoutes(
    app,
    authCtx,
    messengerDeps && calls && messengerDeps.config.calls
      ? {
          calls,
          url: messengerDeps.config.calls.publicUrl,
          isOnFor: (accountId) => isOnFor(messengerDeps.config, accountId),
        }
      : null,
  );
  registerMessengerContactRoutes(app, authCtx, messengerDeps);
  // A block or removal ends calls at once, not only at the next round.
  app.addHook('onResponse', async (request) => {
    if (request.method === 'GET' || !/^\/v1\/messenger\/(blocks|contacts)/.test(request.url))
      return;
    void calls?.sweep();
  });
  registerMessengerNameRoute(app, authCtx, messengerDeps);
  registerMessengerPeopleRoutes(
    app,
    authCtx,
    messengerDeps && {
      ...messengerDeps,
      presence: options.presence ?? createMemoryPresenceStore(),
    },
  );
  registerMessengerReportRoute(app, authCtx, messengerDeps);
  registerMessengerIdentityCheckRoutes(app, authCtx, messengerDeps);
  registerMessengerDeviceRoutes(app, authCtx, messengerDeps);
  registerMessengerResetWaitRoutes(app, authCtx, messengerDeps);
  registerMessengerAdminRoutes(
    app,
    adminCtx,
    messengerDeps && lifecycle ? { ...messengerDeps, lifecycle } : null,
  );
  registerMessengerPushRoutes(
    app,
    authCtx,
    messengerDeps && {
      config: messengerDeps.config,
      store: options.pushStore ?? createMemoryPushStore(),
      fetch: options.pushFetch ?? fetch,
      now: Date.now,
    },
  );
  registerMessengerPolicyRoute(
    app,
    messengerDeps && {
      policySecret: messengerDeps.config.policySecret,
      serverName: messengerDeps.config.serverName,
      store: directory ? openPolicyFacts(messengerDeps.safety, directory) : messengerDeps.safety,
      rules: ruleTable(messengerDeps.config.safety.minorsEnabled),
      isPlaintext: messengerDeps.config.plaintext === true,
      ...(directory && options.chatStore
        ? {
            gate: chatRoomGate(options.chatStore, directory, config.chat.transport === 'matrix'),
          }
        : {}),
      reset: messengerDeps.reset,
      // Only where the workers run: elsewhere the relay that runs them finds the job by itself.
      ...(options.enableMessengerWorker && notices ? { onNotice: notices.kick } : {}),
    },
  );

  return app;
}
