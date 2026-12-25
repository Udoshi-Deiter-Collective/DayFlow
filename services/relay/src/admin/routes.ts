import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { notifyOwner } from '../auth/owner-notice.js';
import { hashClientIp } from '../auth/sessions.js';
import { clearAccountAttempts, clearAttempts } from '../auth/step-up-limits.js';
import { newUlid } from '../crypto/ulid.js';
import type { RuntimeSystemSettings } from '../db/admin-repository.js';
import type { Mailer } from '../mail/mailer.js';
import type { AiCredentialManager } from './ai-store.js';
import { type AdminContext, authenticateAdmin } from './auth.js';
import type { AdminOAuthProviderId, OAuthCredentialManager } from './oauth-store.js';
import type { LiveLogEvent } from './telemetry.js';

export interface AdminRoutesDeps extends AdminContext {
  readonly mailer: Mailer;
  readonly redis?: Redis;
  readonly internalFetch?: typeof fetch;
  readonly oauthManager?: OAuthCredentialManager;
  readonly aiManager?: AiCredentialManager;
  readonly assistantFetch?: typeof fetch;
}

export interface SystemAlert {
  readonly id: string;
  readonly severity: 'critical' | 'warning' | 'info';
  readonly title: string;
  readonly detail: string;
  readonly metric?: string;
}

function parseRangeHours(raw: unknown): {
  range: '24h' | '7d' | '30d';
  hours: number;
  days: number;
} {
  if (raw === '24h') return { range: '24h', hours: 24, days: 7 };
  if (raw === '30d') return { range: '30d', hours: 24 * 30, days: 30 };
  return { range: '7d', hours: 24 * 7, days: 14 };
}

function toCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const raw = typeof val === 'object' ? JSON.stringify(val) : String(val);
  // Neutralize CSV formula injection (OWASP CSV injection defense)
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

function serializeCsv(rows: ReadonlyArray<Record<string, unknown>>): string {
  if (rows.length === 0) return '';
  const first = rows[0];
  if (!first) return '';
  const headers = Object.keys(first);
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => toCsvCell(row[h])).join(','));
  }
  return `${lines.join('\n')}\n`;
}

function buildAlerts(input: {
  settings: RuntimeSystemSettings;
  httpErrorRatePct: number;
  p95LatencyMs: number;
  pgStatus: 'ok' | 'error';
  redisStatus: 'ok' | 'error';
  pendingDevices: number;
  failedLoginsLastHour: number;
  aiCallsToday: number;
}): SystemAlert[] {
  const alerts: SystemAlert[] = [];
  if (input.pgStatus !== 'ok') {
    alerts.push({
      id: 'pg-down',
      severity: 'critical',
      title: 'PostgreSQL readiness check failed',
      detail: 'Primary database health probe returned an error.',
    });
  }
  if (input.redisStatus !== 'ok') {
    alerts.push({
      id: 'redis-down',
      severity: 'critical',
      title: 'Redis readiness check failed',
      detail: 'Session challenges and rate-limit store are degraded.',
    });
  }
  if (input.settings.maintenanceMode.enabled) {
    alerts.push({
      id: 'maintenance-active',
      severity: 'warning',
      title: 'Maintenance mode is active',
      detail: input.settings.maintenanceMode.message,
    });
  }
  if (input.httpErrorRatePct >= input.settings.alertThresholds.errorRatePctWarn) {
    alerts.push({
      id: 'error-rate-high',
      severity:
        input.httpErrorRatePct >= input.settings.alertThresholds.errorRatePctWarn * 2
          ? 'critical'
          : 'warning',
      title: 'Elevated HTTP error rate',
      detail: `Observed ${input.httpErrorRatePct}% errors vs ${input.settings.alertThresholds.errorRatePctWarn}% warning threshold.`,
      metric: `${input.httpErrorRatePct}%`,
    });
  }
  if (input.p95LatencyMs >= input.settings.alertThresholds.p95LatencyMsWarn) {
    alerts.push({
      id: 'latency-high',
      severity: 'warning',
      title: 'Elevated P95 API latency',
      detail: `Observed ${input.p95LatencyMs} ms vs ${input.settings.alertThresholds.p95LatencyMsWarn} ms warning threshold.`,
      metric: `${input.p95LatencyMs} ms`,
    });
  }
  if (input.failedLoginsLastHour >= input.settings.alertThresholds.failedLoginsPerHourWarn) {
    alerts.push({
      id: 'failed-logins-spike',
      severity: 'warning',
      title: 'Elevated failed admin login attempts',
      detail: `${input.failedLoginsLastHour} failed attempts in the past hour.`,
      metric: `${input.failedLoginsLastHour}/hr`,
    });
  }
  if (
    input.settings.aiGovernance.globalDailyLimit > 0 &&
    input.aiCallsToday >= input.settings.aiGovernance.globalDailyLimit * 0.85
  ) {
    alerts.push({
      id: 'ai-quota-near',
      severity: 'warning',
      title: 'Glance AI daily quota approaching ceiling',
      detail: `${input.aiCallsToday} / ${input.settings.aiGovernance.globalDailyLimit} calls used today.`,
      metric: `${input.aiCallsToday}/${input.settings.aiGovernance.globalDailyLimit}`,
    });
  }
  if (input.pendingDevices > 0) {
    alerts.push({
      id: 'pending-devices',
      severity: 'info',
      title: `${input.pendingDevices} device${input.pendingDevices === 1 ? '' : 's'} awaiting approval`,
      detail: 'Users have secondary devices in DF-141 pending approval state.',
      metric: String(input.pendingDevices),
    });
  }
  return alerts;
}

const updateUserBodySchema = z.object({
  displayName: z.string().trim().min(1).max(40).optional(),
  forceVerify: z.boolean().optional(),
  suspend: z.boolean().optional(),
  suspendReason: z.string().trim().max(240).optional(),
});

const deletionBodySchema = z.object({
  action: z.enum(['schedule', 'cancel', 'purge']),
  graceDays: z.number().int().min(1).max(90).optional(),
});

const updateSettingsBodySchema = z.object({
  maintenanceMode: z
    .object({
      enabled: z.boolean(),
      message: z.string().trim().min(1).max(280),
    })
    .optional(),
  authControls: z
    .object({
      emailAuthEnabled: z.boolean(),
      registrationOpen: z.boolean(),
      oauthGoogle: z.boolean(),
      oauthMicrosoft: z.boolean(),
      oauthGithub: z.boolean(),
      oauthApple: z.boolean(),
    })
    .optional(),
  telemetryControls: z
    .object({
      logLevel: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']),
      retentionDays: z.number().int().min(1).max(365),
      clientTelemetryEnabled: z.boolean(),
    })
    .optional(),
  aiGovernance: z
    .object({
      enabled: z.boolean(),
      ttsEnabled: z.boolean(),
      globalDailyLimit: z.number().int().min(0).max(1_000_000),
      perUserDailyLimit: z.number().int().min(0).max(50_000),
    })
    .optional(),
  alertThresholds: z
    .object({
      errorRatePctWarn: z.number().min(0.1).max(100),
      p95LatencyMsWarn: z.number().min(10).max(60_000),
      failedLoginsPerHourWarn: z.number().int().min(1).max(10_000),
    })
    .optional(),
});

const oauthProviderParamSchema = z.object({
  provider: z.enum(['google', 'microsoft', 'slack', 'github', 'dropbox', 'spotify']),
});

const saveOAuthBodySchema = z.object({
  clientId: z.string().trim().min(4, 'Client ID must be at least 4 characters.').max(300),
  clientSecret: z.string().trim().max(500).optional(),
  tenant: z
    .string()
    .trim()
    .regex(
      /^[a-zA-Z0-9.-]{2,64}$/,
      'Microsoft tenant must be common, organizations, consumers, a domain, or a tenant GUID.',
    )
    .optional(),
});

export function registerAdminRoutes(app: FastifyInstance, deps: AdminRoutesDeps): void {
  const fetchFn = deps.internalFetch ?? fetch;

  const tellOwner = async (
    request: FastifyRequest<{ Params: { id: string } }>,
    notice: Parameters<typeof notifyOwner>[3],
  ): Promise<void> => {
    const detail = await deps.adminRepo.getAccountDetail(request.params.id);
    if (detail) notifyOwner(deps, request.log, detail.account, notice);
  };

  async function recordAdminAction(
    request: FastifyRequest,
    principal: { sessionId: string; username: string },
    action: string,
    targetType: string | null,
    targetId: string | null,
    details: Record<string, unknown>,
  ): Promise<void> {
    const id = newUlid();
    await deps.adminRepo.appendAdminAudit({
      id,
      adminUsername: principal.username,
      sessionId: principal.sessionId,
      action,
      targetType,
      targetId,
      details,
      ipHash: hashClientIp(deps.config, request.ip),
    });
    deps.telemetry.emitLiveEvent({
      id,
      kind: 'admin',
      level: 'info',
      timestamp: new Date().toISOString(),
      summary: `Admin ${action}${targetId ? ` (${targetId})` : ''}`,
      metadata: { action, targetType, targetId, ...details },
    });
  }

  // ── 1. Executive Overview ──────────────────────────────────────────────────
  app.get<{ Querystring: { range?: string } }>(
    '/v1/admin/overview',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      await deps.telemetry.flush();
      const { range, hours, days } = parseRangeHours(request.query.range);

      const [
        counts,
        integrationCounts,
        httpAnalytics,
        usageAnalytics,
        aiAnalytics,
        userGrowth,
        infra,
        settings,
        topUsersRes,
        recentAdminAudit,
      ] = await Promise.all([
        deps.adminRepo.getOverviewCounts(),
        deps.adminRepo.getIntegrationProviderCounts(),
        deps.adminRepo.getHttpAnalytics(hours),
        deps.adminRepo.getUsageAnalytics(hours),
        deps.adminRepo.getAiAnalytics(hours),
        deps.adminRepo.getUserGrowthSeries(days),
        deps.telemetry.collectLiveInfrastructure(),
        deps.telemetry.getSettings(true),
        deps.adminRepo.listAccounts({ limit: 8, offset: 0 }),
        deps.adminRepo.listAdminAudit({ action: 'admin.login_failed', limit: 100 }),
      ]);

      const routeTraffic = (prefix: string): { requests: number; errorRatePct: number } => {
        let requests = 0;
        let errors = 0;
        for (const ep of httpAnalytics.topEndpoints) {
          if (ep.route.startsWith(prefix)) {
            requests += ep.count;
            errors += ep.errorCount;
          }
        }
        return {
          requests,
          errorRatePct: requests > 0 ? Math.round((errors / requests) * 1000) / 10 : 0,
        };
      };

      const suiteProviders = [
        {
          id: 'google_workspace',
          name: 'Google Workspace',
          category: 'Mail · Calendar · Drive · Classroom',
          mode: 'PKCE OAuth',
          configured: Boolean(deps.config.oauth.google),
          connectedAccounts: integrationCounts['google_workspace'] ?? 0,
          ...routeTraffic('/v1/integrations/google/'),
        },
        {
          id: 'microsoft_365',
          name: 'Microsoft 365',
          category: 'Outlook · Calendar · OneDrive · Teams',
          mode: 'PKCE OAuth',
          configured: Boolean(deps.config.oauth.microsoft),
          connectedAccounts: integrationCounts['microsoft_365'] ?? 0,
          ...routeTraffic('/v1/integrations/microsoft/'),
        },
        {
          id: 'canvas_lms',
          name: 'Canvas LMS',
          category: 'Courses · Assignments · Deadlines',
          mode: 'Token + HTTPS',
          configured: true,
          connectedAccounts: integrationCounts['canvas_lms'] ?? 0,
          ...routeTraffic('/v1/integrations/canvas/'),
        },
        {
          id: 'slack',
          name: 'Slack',
          category: 'Mentions · Saved Triage',
          mode: 'OAuth v2',
          configured: Boolean(deps.config.oauth.slack),
          connectedAccounts: integrationCounts['slack'] ?? 0,
          ...routeTraffic('/v1/integrations/slack/'),
        },
        {
          id: 'github_workspace',
          name: 'GitHub',
          category: 'PR Reviews · Issues · Notifications',
          mode: 'OAuth',
          configured: Boolean(deps.config.oauth.github),
          connectedAccounts: integrationCounts['github_workspace'] ?? 0,
          ...routeTraffic('/v1/integrations/github/'),
        },
        {
          id: 'dropbox',
          name: 'Dropbox',
          category: 'Recent Files',
          mode: 'OAuth',
          configured: Boolean(deps.config.oauth.dropbox),
          connectedAccounts: integrationCounts['dropbox'] ?? 0,
          ...routeTraffic('/v1/integrations/dropbox/'),
        },
        {
          id: 'spotify',
          name: 'Spotify',
          category: 'Now Playing · Playback · Playlists · Queue',
          mode: 'PKCE OAuth',
          configured: Boolean(deps.config.oauth.spotify),
          connectedAccounts: integrationCounts['spotify'] ?? 0,
          ...routeTraffic('/v1/integrations/spotify/'),
        },
        {
          id: 'ics_proxy',
          name: 'ICS Calendar Proxy',
          category: 'Canvas · Blackboard · Moodle · Outlook',
          mode: 'Zero-IT Proxy',
          configured: true,
          connectedAccounts: 0,
          ...routeTraffic('/v1/integrations/ics/'),
        },
      ];

      const oneHourAgo = Date.now() - 3600_000;
      const failedLoginsLastHour = recentAdminAudit.items.filter(
        (a) => Date.parse(a.createdAt) >= oneHourAgo,
      ).length;

      const alerts = buildAlerts({
        settings,
        httpErrorRatePct: httpAnalytics.errorRatePct,
        p95LatencyMs: httpAnalytics.p95LatencyMs,
        pgStatus: infra.pgStatus,
        redisStatus: infra.redisStatus,
        pendingDevices: counts.pendingDevices,
        failedLoginsLastHour,
        aiCallsToday: aiAnalytics.callsTodayGlobal,
      });

      const criticalCount = alerts.filter((a) => a.severity === 'critical').length;
      const warnCount = alerts.filter((a) => a.severity === 'warning').length;
      const healthScore = Math.max(0, 100 - criticalCount * 35 - warnCount * 10);

      return reply.code(200).send({
        range,
        generatedAt: new Date().toISOString(),
        healthScore,
        alerts,
        counts,
        http: httpAnalytics,
        usage: usageAnalytics,
        ai: aiAnalytics,
        userGrowth,
        infrastructure: infra,
        topUsers: topUsersRes.items,
        suiteProviders,
        settingsSummary: {
          maintenanceEnabled: settings.maintenanceMode.enabled,
          logLevel: settings.telemetryControls.logLevel,
          aiProvider: deps.config.ai.provider,
          aiModel: deps.config.ai.model,
          ttsProvider: deps.config.tts.provider,
        },
      });
    },
  );

  // ── 2. Users Directory & User 360° Drill-Down ─────────────────────────────
  app.get<{
    Querystring: { search?: string; status?: string; limit?: string; offset?: string };
  }>(
    '/v1/admin/users',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      await deps.telemetry.flush();
      const statusRaw = request.query.status ?? 'all';
      const status =
        statusRaw === 'active' ||
        statusRaw === 'suspended' ||
        statusRaw === 'deleting' ||
        statusRaw === 'unverified'
          ? statusRaw
          : 'all';
      const limit = Number(request.query.limit ?? 50) || 50;
      const offset = Number(request.query.offset ?? 0) || 0;

      const result = await deps.adminRepo.listAccounts({
        search: request.query.search ?? '',
        status,
        limit,
        offset,
      });

      return reply.code(200).send(result);
    },
  );

  app.get<{ Params: { id: string }; Querystring: { range?: string } }>(
    '/v1/admin/users/:id',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      await deps.telemetry.flush();
      const { range, hours } = parseRangeHours(request.query.range);
      const accountId = request.params.id;

      const detail = await deps.adminRepo.getAccountDetail(accountId);
      if (!detail) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'User account not found.' },
        });
      }

      const [httpAnalytics, usageAnalytics, aiAnalytics, recentHttp, recentUsage, recentAi] =
        await Promise.all([
          deps.adminRepo.getHttpAnalytics(hours, accountId),
          deps.adminRepo.getUsageAnalytics(hours, accountId),
          deps.adminRepo.getAiAnalytics(hours, accountId),
          deps.adminRepo.queryHttpLogs({ accountId, sinceHours: hours, limit: 50 }),
          deps.adminRepo.queryUsageEvents({ accountId, sinceHours: hours, limit: 50 }),
          deps.adminRepo.queryAiUsageLogs({ accountId, sinceHours: hours, limit: 30 }),
        ]);

      return reply.code(200).send({
        range,
        ...detail,
        telemetry: {
          http: httpAnalytics,
          usage: usageAnalytics,
          ai: aiAnalytics,
          recentHttp: recentHttp.items,
          recentUsage: recentUsage.items,
          recentAi: recentAi.items,
        },
      });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/v1/admin/users/:id',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const parsed = updateUserBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: parsed.error.issues[0]?.message ?? 'Invalid account update payload.',
          },
        });
      }

      const updated = await deps.adminRepo.updateAccount(request.params.id, {
        ...(parsed.data.displayName !== undefined ? { displayName: parsed.data.displayName } : {}),
        ...(parsed.data.forceVerify !== undefined ? { forceVerify: parsed.data.forceVerify } : {}),
        ...(parsed.data.suspend !== undefined ? { suspend: parsed.data.suspend } : {}),
        ...(parsed.data.suspendReason !== undefined
          ? { suspendReason: parsed.data.suspendReason }
          : {}),
      });
      if (!updated) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'User account not found.' },
        });
      }

      if (parsed.data.suspend === true) await deps.messenger?.endSessions(request.params.id);

      const actionName =
        parsed.data.suspend === true
          ? 'user.suspended'
          : parsed.data.suspend === false
            ? 'user.unsuspended'
            : parsed.data.forceVerify
              ? 'user.force_verified'
              : 'user.updated';

      await recordAdminAction(request, principal, actionName, 'account', request.params.id, {
        ...parsed.data,
      });

      return reply.code(200).send({ account: updated });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/admin/users/:id/revoke-sessions',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const revokedCount = await deps.adminRepo.revokeAllUserSessions(request.params.id);
      await deps.messenger?.endSessions(request.params.id);
      await recordAdminAction(
        request,
        principal,
        'user.sessions_revoked',
        'account',
        request.params.id,
        { revokedCount },
      );

      return reply.code(200).send({ ok: true, revokedCount });
    },
  );

  app.post<{ Params: { id: string; deviceId: string } }>(
    '/v1/admin/users/:id/devices/:deviceId/approve',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const ok = await deps.adminRepo.manageAccountDevice(
        request.params.id,
        request.params.deviceId,
        'approve',
      );
      if (!ok) {
        return reply.code(404).send({
          error: { code: 'DEVICE_NOT_PENDING', message: 'Pending device not found.' },
        });
      }
      await recordAdminAction(
        request,
        principal,
        'user.device_approved',
        'device',
        request.params.deviceId,
        { accountId: request.params.id },
      );
      return reply.code(200).send({ ok: true });
    },
  );

  app.delete<{ Params: { id: string; deviceId: string } }>(
    '/v1/admin/users/:id/devices/:deviceId',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const ok = await deps.adminRepo.manageAccountDevice(
        request.params.id,
        request.params.deviceId,
        'revoke',
      );
      if (!ok) {
        return reply.code(404).send({
          error: { code: 'DEVICE_NOT_FOUND', message: 'Device not found or already revoked.' },
        });
      }
      await deps.messenger?.endSessions(request.params.id, request.params.deviceId);
      await recordAdminAction(
        request,
        principal,
        'user.device_revoked',
        'device',
        request.params.deviceId,
        { accountId: request.params.id },
      );
      await clearAttempts(deps.challenges, request.params.id, request.params.deviceId);
      await clearAccountAttempts(deps.challenges, request.params.id);
      return reply.code(200).send({ ok: true });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/v1/admin/users/:id/totp',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const ok = await deps.adminRepo.resetSecurityFactor(request.params.id, 'totp');
      if (!ok) {
        return reply.code(404).send({
          error: { code: 'TOTP_NOT_FOUND', message: 'No TOTP factor enrolled on this account.' },
        });
      }
      await recordAdminAction(
        request,
        principal,
        'user.totp_reset',
        'account',
        request.params.id,
        {},
      );
      await clearAccountAttempts(deps.challenges, request.params.id);
      await tellOwner(request, {
        event: 'admin.totp_reset',
        subject: 'An administrator turned off your authenticator app',
        summary:
          'The person who runs your DayFlow server turned off the authenticator app of your account. If you did not ask for this, contact them.',
      });
      return reply.code(200).send({ ok: true });
    },
  );

  app.delete<{ Params: { id: string; passkeyId: string } }>(
    '/v1/admin/users/:id/passkeys/:passkeyId',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const ok = await deps.adminRepo.resetSecurityFactor(
        request.params.id,
        'passkey',
        request.params.passkeyId,
      );
      if (!ok) {
        return reply.code(404).send({
          error: { code: 'PASSKEY_NOT_FOUND', message: 'Passkey not found on this account.' },
        });
      }
      await recordAdminAction(
        request,
        principal,
        'user.passkey_removed',
        'passkey',
        request.params.passkeyId,
        { accountId: request.params.id },
      );
      await tellOwner(request, {
        event: 'admin.passkey_removed',
        subject: 'An administrator removed a passkey',
        summary:
          'The person who runs your DayFlow server removed a passkey from your account. If you did not ask for this, contact them.',
      });
      return reply.code(200).send({ ok: true });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/admin/users/:id/deletion',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const parsed = deletionBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Provide action: schedule | cancel | purge.' },
        });
      }

      const scheduledFor =
        parsed.data.action === 'schedule'
          ? new Date(Date.now() + (parsed.data.graceDays ?? 30) * 86400_000)
          : undefined;

      const ok = await deps.adminRepo.manageAccountDeletion(
        request.params.id,
        parsed.data.action,
        scheduledFor,
      );
      if (!ok) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'User account not found.' },
        });
      }
      if (parsed.data.action !== 'cancel') await deps.messenger?.endSessions(request.params.id);
      await recordAdminAction(
        request,
        principal,
        `user.deletion_${parsed.data.action}`,
        'account',
        request.params.id,
        { graceDays: parsed.data.graceDays ?? 30 },
      );
      return reply.code(200).send({ ok: true, action: parsed.data.action });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/admin/users/:id/export',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const detail = await deps.adminRepo.getAccountDetail(request.params.id);
      if (!detail) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'User account not found.' },
        });
      }
      const [httpLogs, usageLogs, aiLogs] = await Promise.all([
        deps.adminRepo.queryHttpLogs({
          accountId: request.params.id,
          sinceHours: 24 * 30,
          limit: 250,
        }),
        deps.adminRepo.queryUsageEvents({
          accountId: request.params.id,
          sinceHours: 24 * 30,
          limit: 250,
        }),
        deps.adminRepo.queryAiUsageLogs({
          accountId: request.params.id,
          sinceHours: 24 * 30,
          limit: 100,
        }),
      ]);

      await recordAdminAction(
        request,
        principal,
        'user.exported',
        'account',
        request.params.id,
        {},
      );
      reply.header(
        'content-disposition',
        `attachment; filename="dayflow-user-${request.params.id}.json"`,
      );
      return reply.code(200).send({
        exportedAt: new Date().toISOString(),
        exportedBy: principal.username,
        ...detail,
        httpLogs: httpLogs.items,
        usageEvents: usageLogs.items,
        aiLogs: aiLogs.items,
      });
    },
  );

  // ── 3. System Infrastructure, Settings & Maintenance Controls ─────────────
  app.get<{ Querystring: { range?: string } }>(
    '/v1/admin/system/health',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const { hours } = parseRangeHours(request.query.range ?? '24h');
      const [live, snapshots, tableStats, settings] = await Promise.all([
        deps.telemetry.collectLiveInfrastructure(),
        deps.adminRepo.listSystemSnapshots(hours, 180),
        deps.adminRepo.getTableStats(),
        deps.telemetry.getSettings(true),
      ]);

      // Sanitized runtime configuration (zero secrets ever exposed)
      const sanitizedConfig = {
        bind: deps.config.bind,
        port: deps.config.port,
        isLocalOnlyBind: deps.config.isLocalOnlyBind,
        publicUrl: deps.config.publicUrl,
        webOrigin: deps.config.webOrigin,
        allowOrigins: deps.config.allowOrigins,
        trustProxy: deps.config.trustProxy,
        envLogLevel: deps.config.logLevel,
        activeLogLevel: app.log.level,
        emailAuthEnvEnabled: deps.config.emailAuthEnabled,
        smtpFrom: deps.config.smtpFrom,
        oauthConfigured: {
          google: deps.config.oauth.google !== null,
          microsoft: deps.config.oauth.microsoft !== null,
          github: deps.config.oauth.github !== null,
          slack: deps.config.oauth.slack !== null,
          dropbox: deps.config.oauth.dropbox !== null,
          spotify: deps.config.oauth.spotify !== null,
          apple: deps.config.oauth.apple !== null,
        },
        ai: {
          provider: deps.config.ai.provider,
          model: deps.config.ai.model,
          apiKeyConfigured: deps.config.ai.apiKey !== null,
        },
        tts: {
          provider: deps.config.tts.provider,
          voice: deps.config.tts.voice || null,
          apiKeyConfigured: deps.config.tts.apiKey !== null,
        },
      };

      return reply.code(200).send({
        live,
        snapshots,
        tableStats,
        settings,
        config: sanitizedConfig,
      });
    },
  );

  app.get(
    '/v1/admin/system/settings',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      const settings = await deps.telemetry.getSettings(true);
      return reply.code(200).send({ settings });
    },
  );

  app.patch(
    '/v1/admin/system/settings',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const parsed = updateSettingsBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_SETTINGS',
            message: parsed.error.issues[0]?.message ?? 'Invalid settings payload.',
          },
        });
      }

      let updated = await deps.telemetry.getSettings(true);
      const changedKeys: string[] = [];

      if (parsed.data.maintenanceMode) {
        updated = await deps.adminRepo.setSystemSetting(
          'maintenanceMode',
          parsed.data.maintenanceMode,
          principal.username,
        );
        changedKeys.push('maintenanceMode');
      }
      if (parsed.data.authControls) {
        updated = await deps.adminRepo.setSystemSetting(
          'authControls',
          parsed.data.authControls,
          principal.username,
        );
        changedKeys.push('authControls');
      }
      if (parsed.data.telemetryControls) {
        updated = await deps.adminRepo.setSystemSetting(
          'telemetryControls',
          parsed.data.telemetryControls,
          principal.username,
        );
        app.log.level = parsed.data.telemetryControls.logLevel;
        changedKeys.push('telemetryControls');
      }
      if (parsed.data.aiGovernance) {
        updated = await deps.adminRepo.setSystemSetting(
          'aiGovernance',
          parsed.data.aiGovernance,
          principal.username,
        );
        changedKeys.push('aiGovernance');
      }
      if (parsed.data.alertThresholds) {
        updated = await deps.adminRepo.setSystemSetting(
          'alertThresholds',
          parsed.data.alertThresholds,
          principal.username,
        );
        changedKeys.push('alertThresholds');
      }

      deps.telemetry.setCachedSettings(updated);
      await recordAdminAction(
        request,
        principal,
        'system.settings_updated',
        'system_settings',
        null,
        {
          changedKeys,
        },
      );

      return reply.code(200).send({ settings: updated });
    },
  );

  // ── Encrypted OAuth Integration Credentials (Hub & Sign-In) ───────────────

  app.get(
    '/v1/admin/integrations/oauth',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      if (!deps.oauthManager) {
        return reply.code(503).send({
          error: {
            code: 'OAUTH_MANAGER_UNAVAILABLE',
            message: 'OAuth credential store unavailable.',
          },
        });
      }
      const connectedCounts = await deps.adminRepo.getIntegrationProviderCounts();
      const providers = await deps.oauthManager.listProviders(connectedCounts);
      return reply.code(200).send({
        publicUrl: deps.config.publicUrl,
        providers,
      });
    },
  );

  app.put(
    '/v1/admin/integrations/oauth/:provider',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      if (!deps.oauthManager) {
        return reply.code(503).send({
          error: {
            code: 'OAUTH_MANAGER_UNAVAILABLE',
            message: 'OAuth credential store unavailable.',
          },
        });
      }

      const paramRes = oauthProviderParamSchema.safeParse(request.params);
      if (!paramRes.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_PROVIDER', message: 'Unsupported OAuth provider.' },
        });
      }
      const bodyRes = saveOAuthBodySchema.safeParse(request.body);
      if (!bodyRes.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_OAUTH_CREDENTIALS',
            message: bodyRes.error.issues[0]?.message ?? 'Invalid OAuth credentials.',
          },
        });
      }

      const provider: AdminOAuthProviderId = paramRes.data.provider;
      const secretTrimmed = bodyRes.data.clientSecret?.trim() ?? '';
      if (secretTrimmed.length > 0 && secretTrimmed.length < 8) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_OAUTH_CREDENTIALS',
            message: 'Client Secret must be at least 8 characters when provided.',
          },
        });
      }

      try {
        const result = await deps.oauthManager.saveProvider(
          provider,
          {
            clientId: bodyRes.data.clientId,
            ...(secretTrimmed.length > 0 ? { clientSecret: secretTrimmed } : {}),
            ...(bodyRes.data.tenant ? { tenant: bodyRes.data.tenant } : {}),
          },
          principal.username,
        );

        await recordAdminAction(
          request,
          principal,
          'integrations.oauth_updated',
          'oauth_provider',
          provider,
          {
            provider,
            updatedSecret: result.updatedSecret,
            ...(provider === 'microsoft' ? { tenant: bodyRes.data.tenant ?? 'common' } : {}),
          },
        );

        const connectedCounts = await deps.adminRepo.getIntegrationProviderCounts();
        const providers = await deps.oauthManager.listProviders(connectedCounts);
        const current = providers.find((p) => p.id === provider) ?? null;
        return reply.code(200).send({ ok: true, provider: current, providers });
      } catch (err) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_OAUTH_CREDENTIALS',
            message: err instanceof Error ? err.message : 'Could not save OAuth credentials.',
          },
        });
      }
    },
  );

  app.delete(
    '/v1/admin/integrations/oauth/:provider',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      if (!deps.oauthManager) {
        return reply.code(503).send({
          error: {
            code: 'OAUTH_MANAGER_UNAVAILABLE',
            message: 'OAuth credential store unavailable.',
          },
        });
      }

      const paramRes = oauthProviderParamSchema.safeParse(request.params);
      if (!paramRes.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_PROVIDER', message: 'Unsupported OAuth provider.' },
        });
      }
      const provider: AdminOAuthProviderId = paramRes.data.provider;
      const cleared = await deps.oauthManager.clearProvider(provider, principal.username);

      await recordAdminAction(
        request,
        principal,
        'integrations.oauth_cleared',
        'oauth_provider',
        provider,
        { provider, cleared },
      );

      const connectedCounts = await deps.adminRepo.getIntegrationProviderCounts();
      const providers = await deps.oauthManager.listProviders(connectedCounts);
      const current = providers.find((p) => p.id === provider) ?? null;
      return reply.code(200).send({ ok: true, cleared, provider: current, providers });
    },
  );

  app.post(
    '/v1/admin/system/actions/snapshot',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      const snapshot = await deps.telemetry.captureAndStoreSnapshot();
      await recordAdminAction(
        request,
        principal,
        'system.snapshot_captured',
        'metrics',
        snapshot.id,
        {},
      );
      return reply.code(200).send({ snapshot });
    },
  );

  app.post(
    '/v1/admin/system/actions/flush-redis',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      let deletedKeys = 0;
      if (deps.redis) {
        // Safely delete only DayFlow relay prefix keys (challenges & rate limits), never unrelated keys.
        let cursor = '0';
        do {
          const [nextCursor, keys] = await deps.redis.scan(
            cursor,
            'MATCH',
            'wh:relay:*',
            'COUNT',
            200,
          );
          cursor = nextCursor;
          if (keys.length > 0) {
            deletedKeys += await deps.redis.del(...keys);
          }
        } while (cursor !== '0');
      }

      await recordAdminAction(request, principal, 'system.redis_flushed', 'redis', null, {
        deletedKeys,
      });
      return reply.code(200).send({ ok: true, deletedKeys });
    },
  );

  app.post(
    '/v1/admin/system/actions/flush-rss',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      let cleared = 0;
      let webReachable = false;
      try {
        const res = await fetchFn(`${deps.config.webInternalUrl}/internal/rss-flush`, {
          method: 'POST',
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          const data = (await res.json()) as { cleared?: number };
          cleared = Number(data.cleared ?? 0);
          webReachable = true;
        }
      } catch {
        webReachable = false;
      }

      await recordAdminAction(request, principal, 'system.rss_cache_flushed', 'rss_cache', null, {
        cleared,
        webReachable,
      });
      return reply.code(200).send({ ok: true, cleared, webReachable });
    },
  );

  app.post<{ Body: { retentionDays?: number } }>(
    '/v1/admin/system/actions/prune-logs',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const settings = await deps.telemetry.getSettings(true);
      const rawDays = (request.body as { retentionDays?: unknown } | null)?.retentionDays;
      const retentionDays =
        typeof rawDays === 'number' && Number.isFinite(rawDays)
          ? Math.min(Math.max(Math.floor(rawDays), 1), 365)
          : settings.telemetryControls.retentionDays;

      const result = await deps.adminRepo.pruneOldTelemetryLogs(retentionDays);
      await recordAdminAction(request, principal, 'system.logs_pruned', 'telemetry', null, {
        retentionDays,
        ...result,
      });
      return reply.code(200).send({ ok: true, retentionDays, ...result });
    },
  );

  // ── 4. Log Explorer, Live SSE Stream & Export ─────────────────────────────
  app.get<{
    Querystring: {
      q?: string;
      status?: string;
      route?: string;
      accountId?: string;
      service?: string;
      range?: string;
      limit?: string;
      offset?: string;
    };
  }>(
    '/v1/admin/logs/http',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      await deps.telemetry.flush();

      const { hours } = parseRangeHours(request.query.range);
      const statusRaw = request.query.status ?? 'all';
      const statusClass =
        statusRaw === '2xx' ||
        statusRaw === '3xx' ||
        statusRaw === '4xx' ||
        statusRaw === '5xx' ||
        statusRaw === 'errors'
          ? statusRaw
          : 'all';
      const serviceRaw = request.query.service ?? 'all';
      const service = serviceRaw === 'relay' || serviceRaw === 'web' ? serviceRaw : 'all';

      const data = await deps.adminRepo.queryHttpLogs({
        ...(request.query.q ? { search: request.query.q } : {}),
        statusClass,
        ...(request.query.route ? { route: request.query.route } : {}),
        ...(request.query.accountId ? { accountId: request.query.accountId } : {}),
        service,
        sinceHours: hours,
        limit: Number(request.query.limit ?? 100) || 100,
        offset: Number(request.query.offset ?? 0) || 0,
      });
      return reply.code(200).send(data);
    },
  );

  app.get<{
    Querystring: { accountId?: string; eventType?: string; limit?: string; offset?: string };
  }>(
    '/v1/admin/logs/audit',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      const data = await deps.adminRepo.listCrossTenantAuditEvents({
        ...(request.query.accountId ? { accountId: request.query.accountId } : {}),
        ...(request.query.eventType ? { eventType: request.query.eventType } : {}),
        limit: Number(request.query.limit ?? 100) || 100,
        offset: Number(request.query.offset ?? 0) || 0,
      });
      return reply.code(200).send(data);
    },
  );

  app.get<{
    Querystring: {
      accountId?: string;
      eventType?: string;
      surface?: string;
      range?: string;
      limit?: string;
      offset?: string;
    };
  }>(
    '/v1/admin/logs/usage',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      const { hours } = parseRangeHours(request.query.range);
      const data = await deps.adminRepo.queryUsageEvents({
        ...(request.query.accountId ? { accountId: request.query.accountId } : {}),
        ...(request.query.eventType ? { eventType: request.query.eventType } : {}),
        ...(request.query.surface ? { surface: request.query.surface } : {}),
        sinceHours: hours,
        limit: Number(request.query.limit ?? 100) || 100,
        offset: Number(request.query.offset ?? 0) || 0,
      });
      return reply.code(200).send(data);
    },
  );

  app.get<{
    Querystring: {
      accountId?: string;
      kind?: string;
      status?: string;
      range?: string;
      limit?: string;
      offset?: string;
    };
  }>(
    '/v1/admin/logs/ai',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      const { hours } = parseRangeHours(request.query.range);
      const kindRaw = request.query.kind ?? 'all';
      const kind =
        kindRaw === 'chat' || kindRaw === 'stream' || kindRaw === 'tts' ? kindRaw : 'all';
      const data = await deps.adminRepo.queryAiUsageLogs({
        ...(request.query.accountId ? { accountId: request.query.accountId } : {}),
        kind,
        ...(request.query.status ? { status: request.query.status } : {}),
        sinceHours: hours,
        limit: Number(request.query.limit ?? 100) || 100,
        offset: Number(request.query.offset ?? 0) || 0,
      });
      return reply.code(200).send(data);
    },
  );

  app.get<{ Querystring: { action?: string; limit?: string; offset?: string } }>(
    '/v1/admin/logs/admin-audit',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      const data = await deps.adminRepo.listAdminAudit({
        ...(request.query.action ? { action: request.query.action } : {}),
        limit: Number(request.query.limit ?? 100) || 100,
        offset: Number(request.query.offset ?? 0) || 0,
      });
      return reply.code(200).send(data);
    },
  );

  // Real-time SSE live log tail
  app.get(
    '/v1/admin/logs/stream',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      reply.hijack();
      const inherited: Record<string, string | number | string[]> = {};
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) inherited[name] = value;
      }
      reply.raw.writeHead(200, {
        ...inherited,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Content-Type-Options': 'nosniff',
      });

      const send = (event: string, data: unknown) => {
        if (reply.raw.writableEnded || reply.raw.destroyed) return;
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      // Send initial backlog snapshot
      send('backlog', { events: deps.telemetry.getRecentLiveEvents().slice(0, 60) });

      const onLog = (ev: LiveLogEvent) => send('log', ev);
      deps.telemetry.events.on('log', onLog);

      const keepAlive = setInterval(() => {
        if (reply.raw.writableEnded || reply.raw.destroyed) {
          clearInterval(keepAlive);
          return;
        }
        reply.raw.write(': keepalive\n\n');
      }, 20_000);
      keepAlive.unref();

      request.raw.on('close', () => {
        clearInterval(keepAlive);
        deps.telemetry.events.off('log', onLog);
      });
    },
  );

  app.get<{ Querystring: { type?: string; format?: string; range?: string } }>(
    '/v1/admin/logs/export',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      await deps.telemetry.flush();

      const type = request.query.type ?? 'http';
      const format = request.query.format === 'csv' ? 'csv' : 'json';
      const { hours } = parseRangeHours(request.query.range);

      let rows: ReadonlyArray<Record<string, unknown>> = [];
      if (type === 'audit') {
        rows = (await deps.adminRepo.listCrossTenantAuditEvents({ limit: 500 }))
          .items as unknown as Record<string, unknown>[];
      } else if (type === 'usage') {
        rows = (await deps.adminRepo.queryUsageEvents({ sinceHours: hours, limit: 500 }))
          .items as unknown as Record<string, unknown>[];
      } else if (type === 'ai') {
        rows = (await deps.adminRepo.queryAiUsageLogs({ sinceHours: hours, limit: 500 }))
          .items as unknown as Record<string, unknown>[];
      } else if (type === 'admin') {
        rows = (await deps.adminRepo.listAdminAudit({ limit: 500 })).items as unknown as Record<
          string,
          unknown
        >[];
      } else {
        rows = (await deps.adminRepo.queryHttpLogs({ sinceHours: hours, limit: 500 }))
          .items as unknown as Record<string, unknown>[];
      }

      await recordAdminAction(request, principal, 'logs.exported', 'logs', type, {
        format,
        rowCount: rows.length,
      });

      const stamp = new Date().toISOString().slice(0, 10);
      if (format === 'csv') {
        reply.header('Content-Type', 'text/csv; charset=utf-8');
        reply.header(
          'Content-Disposition',
          `attachment; filename="dayflow-${type}-logs-${stamp}.csv"`,
        );
        return reply.code(200).send(serializeCsv(rows));
      }

      reply.header('Content-Type', 'application/json; charset=utf-8');
      reply.header(
        'Content-Disposition',
        `attachment; filename="dayflow-${type}-logs-${stamp}.json"`,
      );
      return reply.code(200).send({
        exportedAt: new Date().toISOString(),
        type,
        count: rows.length,
        items: rows,
      });
    },
  );

  // ── 5. Glance AI & RSS Feed Governance ────────────────────────────────────
  app.get<{ Querystring: { range?: string } }>(
    '/v1/admin/ai/overview',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const { range, hours } = parseRangeHours(request.query.range);
      const [analytics, recent, settings] = await Promise.all([
        deps.adminRepo.getAiAnalytics(hours),
        deps.adminRepo.queryAiUsageLogs({ sinceHours: hours, limit: 50 }),
        deps.telemetry.getSettings(true),
      ]);

      return reply.code(200).send({
        range,
        provider: deps.config.ai.provider,
        model: deps.config.ai.model,
        ttsProvider: deps.config.tts.provider,
        ttsVoice: deps.config.tts.voice || null,
        governance: settings.aiGovernance,
        analytics,
        recentCalls: recent.items,
      });
    },
  );

  app.get(
    '/v1/admin/feeds/overview',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      const stored = await deps.adminRepo.listLatestFeedHealth();
      let webStatus: {
        reachable: boolean;
        cacheSize?: number;
        totalPublishers?: number;
        publishers?: ReadonlyArray<{
          topic: string;
          source: string;
          beat: string;
          urlHost: string;
          local: string | null;
          cached: boolean;
          lastStatus: string;
          lastDurationMs: number;
          lastEntryCount: number;
          lastCheckedAt: string | null;
          lastError: string | null;
        }>;
      } = { reachable: false };

      try {
        const res = await fetchFn(`${deps.config.webInternalUrl}/internal/rss-status`, {
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            cacheSize?: number;
            totalPublishers?: number;
            publishers?: typeof webStatus.publishers;
          };
          webStatus = {
            reachable: true,
            cacheSize: data.cacheSize ?? 0,
            totalPublishers: data.totalPublishers ?? 0,
            ...(data.publishers ? { publishers: data.publishers } : {}),
          };
        }
      } catch {
        webStatus = { reachable: false };
      }

      return reply.code(200).send({
        webStatus,
        history: stored,
      });
    },
  );

  app.post(
    '/v1/admin/feeds/probe',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;

      let probed = 0;
      let okCount = 0;
      let errorCount = 0;
      try {
        const res = await fetchFn(`${deps.config.webInternalUrl}/internal/rss-probe`, {
          method: 'POST',
          signal: AbortSignal.timeout(15_000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            results?: ReadonlyArray<{
              topic: string;
              source: string;
              urlHost: string;
              status: 'ok' | 'error' | 'cached';
              durationMs: number;
              entryCount: number;
              errorMessage: string | null;
            }>;
          };
          const nowIso = new Date().toISOString();
          const items = (data.results ?? []).map((r) => ({
            id: newUlid(),
            checkedAt: nowIso,
            topic: r.topic,
            source: r.source,
            urlHost: r.urlHost,
            status: r.status,
            durationMs: r.durationMs,
            entryCount: r.entryCount,
            errorMessage: r.errorMessage,
          }));
          if (items.length > 0) {
            await deps.adminRepo.insertFeedHealthLogs(items);
          }
          probed = items.length;
          okCount = items.filter((i) => i.status !== 'error').length;
          errorCount = items.filter((i) => i.status === 'error').length;
        }
      } catch {
        return reply.code(502).send({
          error: {
            code: 'WEB_SERVER_UNREACHABLE',
            message: 'Could not reach dayflow-web internal RSS probe endpoint.',
          },
        });
      }

      await recordAdminAction(request, principal, 'feeds.probed', 'rss_feeds', null, {
        probed,
        okCount,
        errorCount,
      });
      return reply.code(200).send({ ok: true, probed, okCount, errorCount });
    },
  );

  // Encrypted Admin AI Credentials Vault (Gemini-first + live hot-reload).
  const saveAiBodySchema = z.object({
    mode: z.enum(['gemini', 'disabled']),
    geminiApiKey: z.string().trim().max(240).optional(),
    model: z.string().trim().max(100).optional(),
    proModel: z.string().trim().max(100).optional(),
    liveModel: z.string().trim().max(120).optional(),
    ttsModel: z.string().trim().max(120).optional(),
    ttsVoice: z.string().trim().max(40).optional(),
    searchGrounding: z.boolean().optional(),
    verify: z.boolean().default(false),
  });

  app.get(
    '/v1/admin/ai/credentials',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      if (!deps.aiManager) {
        return reply.code(503).send({
          error: { code: 'AI_VAULT_UNAVAILABLE', message: 'AI credential store unavailable.' },
        });
      }
      const ai = await deps.aiManager.getSummary();
      return reply.code(200).send({ ai });
    },
  );

  app.put(
    '/v1/admin/ai/credentials',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      if (!deps.aiManager) {
        return reply.code(503).send({
          error: { code: 'AI_VAULT_UNAVAILABLE', message: 'AI credential store unavailable.' },
        });
      }
      const parsed = saveAiBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_AI_CREDENTIALS',
            message: parsed.error.issues[0]?.message ?? 'Invalid AI credential payload.',
          },
        });
      }
      try {
        const res = await deps.aiManager.save(
          {
            mode: parsed.data.mode,
            ...(parsed.data.geminiApiKey ? { geminiApiKey: parsed.data.geminiApiKey } : {}),
            ...(parsed.data.model ? { model: parsed.data.model } : {}),
            ...(parsed.data.proModel ? { proModel: parsed.data.proModel } : {}),
            ...(parsed.data.liveModel ? { liveModel: parsed.data.liveModel } : {}),
            ...(parsed.data.ttsModel ? { ttsModel: parsed.data.ttsModel } : {}),
            ...(parsed.data.ttsVoice ? { ttsVoice: parsed.data.ttsVoice } : {}),
            ...(parsed.data.searchGrounding !== undefined
              ? { searchGrounding: parsed.data.searchGrounding }
              : {}),
            verify: parsed.data.verify,
          },
          principal.username,
          deps.assistantFetch ?? fetch,
        );
        await recordAdminAction(
          request,
          principal,
          'ai.credentials_saved',
          'ai_credentials',
          parsed.data.mode,
          {
            mode: parsed.data.mode,
            updatedKey: res.updatedKey,
            model: res.summary.model,
            proModel: res.summary.proModel,
            ttsVoice: res.summary.ttsVoice,
          },
        );
        return reply.code(200).send({ ok: true, ai: res.summary });
      } catch (err) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_AI_CREDENTIALS',
            message: err instanceof Error ? err.message : 'Could not save AI credentials.',
          },
        });
      }
    },
  );

  app.delete(
    '/v1/admin/ai/credentials',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(deps, request, reply);
      if (!principal) return;
      if (!deps.aiManager) {
        return reply.code(503).send({
          error: { code: 'AI_VAULT_UNAVAILABLE', message: 'AI credential store unavailable.' },
        });
      }
      const res = await deps.aiManager.revertToEnv();
      await recordAdminAction(
        request,
        principal,
        'ai.credentials_reverted',
        'ai_credentials',
        null,
        { cleared: res.cleared, resultingSource: res.summary.source },
      );
      return reply.code(200).send({ ok: true, cleared: res.cleared, ai: res.summary });
    },
  );
}
