import type { FastifyInstance } from 'fastify';
import type { TelemetryHub } from '../admin/telemetry.js';
import type { RelayConfig } from '../config.js';

export interface HealthDeps {
  readonly config: RelayConfig;
  readonly checkDb: () => Promise<boolean>;
  readonly checkRedis: () => Promise<boolean>;
  readonly telemetry?: TelemetryHub;
}

/**
 * Slice 1 public & observability routes:
 *  - GET /v1/health             — liveness & Postgres/Redis readiness
 *  - GET /v1/privacy/manifest   — DF-142 unauthenticated 7th-grade transparency manifest
 *  - GET /v1/auth/providers     — enabled auth methods driven by env config (self-host parity)
 */
export function registerHealthRoutes(app: FastifyInstance, deps: HealthDeps): void {
  app.get('/v1/health', async (_request, reply) => {
    const [dbOk, redisOk] = await Promise.all([deps.checkDb(), deps.checkRedis()]);
    const ok = dbOk && redisOk;
    return reply.code(ok ? 200 : 503).send({
      status: ok ? 'ok' : 'degraded',
      service: 'dayflow-relay',
      postgres: dbOk ? 'ok' : 'error',
      redis: redisOk ? 'ok' : 'error',
      timestamp: new Date().toISOString(),
    });
  });

  // DF-142: "What is this app collecting about me?" — reachable without auth at a 7th-grade reading level.
  app.get('/v1/privacy/manifest', async (_request, reply) => {
    return reply.code(200).send({
      version: 1,
      title: 'What DayFlow stores on this server',
      readingLevel: 'plain-language',
      localFirstGuarantee:
        'You can use DayFlow without an account. Without an account, nothing is sent to this server.',
      storedWhenSignedIn: [
        {
          category: 'Account identity',
          what: 'Your email address, display name, and login methods (passkeys, authenticator app, or linked sign-in).',
          why: 'So you can sign in safely and recover access.',
        },
        {
          category: 'Approved devices',
          what: 'A short device label (like "Chrome on Linux") and when it was last active.',
          why: 'So you must approve any second device before it can connect, and so you can remove a lost device in one click.',
        },
        {
          category: 'Board settings',
          what: 'Your chosen layout mode (Simple or Advanced), tuning code, city, selected topics, and alert limits.',
          why: 'So your preferences match across your approved devices.',
        },
        {
          category: 'Encrypted tasks, pages and files',
          what: 'Only if you turn on sync: a scrambled copy that this server cannot read. It can see how much you store and when it changes.',
          why: 'So your tasks and notebook match across your devices.',
        },
        {
          category: 'Security log',
          what: 'Times when you signed in, added a passkey, or approved or removed a device.',
          why: 'So we can warn you right away if something looks wrong.',
        },
      ],
      neverStored: [
        'Your personal signal history (weather, calendar, health, or finance logs stay on your device).',
        'Message bodies or email contents.',
        'Passwords (DayFlow is passwordless) or SMS phone numbers.',
        'Ad profiles, browsing feeds, or third-party tracking data.',
      ],
      yourControls: {
        exportData: 'Download a full copy of everything stored here anytime.',
        deleteAccount: 'Delete your account with a 30-day window to change your mind.',
        revokeDevice: 'Sign out and block any device immediately.',
      },
      relayMode: deps.config.isLocalOnlyBind ? 'localhost-only' : 'network-bound',
    });
  });

  app.get('/v1/auth/providers', async (_request, reply) => {
    const runtime = deps.telemetry ? await deps.telemetry.getSettings() : null;
    const ac = runtime?.authControls;
    return reply.code(200).send({
      localGuestSupported: true,
      email: deps.config.emailAuthEnabled && (ac?.emailAuthEnabled ?? true),
      passkey: true,
      totpFallback: true,
      sms2faSupported: false,
      oauth: {
        google: deps.config.oauth.google !== null && (ac?.oauthGoogle ?? true),
        apple: deps.config.oauth.apple !== null && (ac?.oauthApple ?? true),
        github: deps.config.oauth.github !== null && (ac?.oauthGithub ?? true),
        microsoft: deps.config.oauth.microsoft !== null && (ac?.oauthMicrosoft ?? true),
      },
    });
  });
}
