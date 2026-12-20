import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { registerEmailAndSessionRoutes } from './auth/email.js';
import { type OAuthTransport, registerOAuthRoutes } from './auth/oauth.js';
import { registerPasskeyRoutes } from './auth/passkey.js';
import type { AuthContext } from './auth/sessions.js';
import { registerTotpRoutes } from './auth/totp.js';
import type { RelayConfig } from './config.js';
import { createMemoryRepository, type RelayRepository } from './db/repository.js';
import { createLoggerOptions } from './logger.js';
import { createMemoryMailer, type Mailer } from './mail/mailer.js';
import { type ChallengeStore, createMemoryChallengeStore } from './redis/stores.js';
import { registerAccountRoutes } from './routes/account.js';
import { type AssistantFetch, registerAssistantRoutes } from './routes/assistant.js';
import { registerDeviceRoutes } from './routes/devices.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerPreferencesRoutes } from './routes/preferences.js';

export interface BuildServerOptions {
  readonly config: RelayConfig;
  readonly checkDb: () => Promise<boolean>;
  readonly checkRedis: () => Promise<boolean>;
  readonly repo?: RelayRepository;
  readonly challenges?: ChallengeStore;
  readonly mailer?: Mailer;
  readonly oauthTransport?: OAuthTransport;
  readonly assistantFetch?: AssistantFetch;
  readonly rateLimitRedis?: Redis;
  readonly logDestination?: NodeJS.WritableStream;
}

export async function buildServer(options: BuildServerOptions): Promise<FastifyInstance> {
  const { config } = options;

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
    allowedHeaders: ['Content-Type', 'Authorization'],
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
      return {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please wait before trying again.',
          retryAfterSeconds: Math.ceil(context.ttl / 1000),
        },
      };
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
    return reply.code(statusCode).send({
      error: {
        code: (error as { code?: string }).code ?? 'BAD_REQUEST',
        message: error instanceof Error ? error.message : 'Request failed.',
      },
    });
  });

  const authCtx: AuthContext = {
    config,
    repo: options.repo ?? createMemoryRepository(),
    challenges: options.challenges ?? createMemoryChallengeStore(),
    mailer: options.mailer ?? createMemoryMailer(),
  };

  registerHealthRoutes(app, {
    config,
    checkDb: options.checkDb,
    checkRedis: options.checkRedis,
  });
  registerEmailAndSessionRoutes(app, authCtx);
  registerPasskeyRoutes(app, authCtx);
  registerTotpRoutes(app, authCtx);
  registerOAuthRoutes(app, authCtx, options.oauthTransport);
  registerDeviceRoutes(app, authCtx);
  registerAccountRoutes(app, authCtx);
  registerPreferencesRoutes(app, authCtx);
  registerAssistantRoutes(app, authCtx, options.assistantFetch);

  return app;
}
