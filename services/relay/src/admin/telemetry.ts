import { EventEmitter } from 'node:events';
import os from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { hashClientIp } from '../auth/sessions.js';
import type { RelayConfig } from '../config.js';
import { constantTimeEqualHex, hmacDigest } from '../crypto/envelope.js';
import { verifyAccessToken } from '../crypto/tokens.js';
import { newUlid } from '../crypto/ulid.js';
import {
  type AdminRepository,
  type AiUsageLogInput,
  DEFAULT_SYSTEM_SETTINGS,
  type FeedHealthLogRecord,
  type HttpRequestLogInput,
  type RuntimeSystemSettings,
  type SystemMetricsSnapshot,
  type UsageEventInput,
} from '../db/admin-repository.js';
import { isUnrecordedPath } from '../messenger/http.js';

export interface LiveLogEvent {
  readonly id: string;
  readonly kind: 'http' | 'audit' | 'usage' | 'ai' | 'admin' | 'error';
  readonly level: 'info' | 'warn' | 'error';
  readonly timestamp: string;
  readonly summary: string;
  readonly route?: string;
  readonly method?: string;
  readonly statusCode?: number;
  readonly durationMs?: number;
  readonly accountId?: string | null;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface LiveInfrastructureStats {
  readonly capturedAt: string;
  readonly uptimeSeconds: number;
  readonly nodeVersion: string;
  readonly platform: string;
  readonly hostname: string;
  readonly cpuCores: number;
  readonly cpuLoad1m: number;
  readonly cpuLoad5m: number;
  readonly cpuLoad15m: number;
  readonly hostMemTotalMb: number;
  readonly hostMemUsedMb: number;
  readonly hostMemUsedPct: number;
  readonly memRssMb: number;
  readonly memHeapUsedMb: number;
  readonly memHeapTotalMb: number;
  readonly eventLoopLagMs: number;
  readonly pgStatus: 'ok' | 'error';
  readonly pgActiveConns: number;
  readonly pgDbSizeBytes: number;
  readonly redisStatus: 'ok' | 'error';
  readonly redisMemBytes: number;
  readonly redisKeys: number;
  readonly redisHitRatioPct: number;
  readonly redisOpsPerSec: number;
  readonly rollingRpm: number;
  readonly rollingErrorRatePct: number;
  readonly rollingP95Ms: number;
}

const MAX_LIVE_BUFFER = 200;
const FLUSH_BATCH_SIZE = 40;
const FLUSH_INTERVAL_MS = 2000;
const SNAPSHOT_INTERVAL_MS = 60_000;

const ALLOWED_CLIENT_EVENTS = new Set([
  'session.start',
  'session.heartbeat',
  'view.open',
  'scenario.switch',
  'orbit.focus',
  'orbit.explore',
  'glance.open',
  'glance.query',
  'feed.open',
  'watch.create',
  'city.change',
  'theme.change',
  'onboarding.complete',
  'client.error',
]);

const FORBIDDEN_META_KEYS = new Set([
  'password',
  'token',
  'secret',
  'authorization',
  'cookie',
  'apikey',
  'prompt',
  'message',
  'body',
  'email',
]);

function sanitizeMetadata(raw: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 12) break;
    const key = k.trim().slice(0, 48);
    if (!key || FORBIDDEN_META_KEYS.has(key.toLowerCase())) continue;
    if (typeof v === 'string') {
      clean[key] = v.slice(0, 160);
      count += 1;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      clean[key] = v;
      count += 1;
    } else if (typeof v === 'boolean') {
      clean[key] = v;
      count += 1;
    }
  }
  return clean;
}

export function deriveInternalTelemetryToken(config: RelayConfig): string {
  return hmacDigest(config.tokenHmacKey, 'dayflow-internal-web-telemetry-v1');
}

export interface TelemetryHubOptions {
  readonly config: RelayConfig;
  readonly adminRepo: AdminRepository;
  readonly checkDb: () => Promise<boolean>;
  readonly checkRedis: () => Promise<boolean>;
  readonly redis?: Redis;
  readonly enableBackgroundTimers?: boolean;
}

export class TelemetryHub {
  readonly events = new EventEmitter();
  private readonly liveBuffer: LiveLogEvent[] = [];
  private readonly httpBuffer: HttpRequestLogInput[] = [];
  private readonly recentReqs: Array<{ ts: number; status: number; durationMs: number }> = [];
  private cachedSettings: RuntimeSystemSettings = structuredClone(DEFAULT_SYSTEM_SETTINGS);
  private settingsLoadedAt = 0;
  private flushTimer: NodeJS.Timeout | null = null;
  private snapshotTimer: NodeJS.Timeout | null = null;
  private loopMonitor: ReturnType<typeof monitorEventLoopDelay> | null = null;

  constructor(private readonly opts: TelemetryHubOptions) {
    this.events.setMaxListeners(64);
    try {
      this.loopMonitor = monitorEventLoopDelay({ resolution: 20 });
      this.loopMonitor.enable();
    } catch {
      this.loopMonitor = null;
    }
    if (opts.enableBackgroundTimers) {
      this.startTimers();
    }
  }

  private startTimers(): void {
    this.flushTimer = setInterval(() => {
      void this.flush().catch(() => {});
    }, FLUSH_INTERVAL_MS);
    this.flushTimer.unref();

    this.snapshotTimer = setInterval(() => {
      void this.captureAndStoreSnapshot().catch(() => {});
    }, SNAPSHOT_INTERVAL_MS);
    this.snapshotTimer.unref();
  }

  async stop(): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.snapshotTimer) {
      clearInterval(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    if (this.loopMonitor) {
      this.loopMonitor.disable();
    }
    await this.flush();
  }

  async getSettings(forceRefresh = false): Promise<RuntimeSystemSettings> {
    if (!forceRefresh && Date.now() - this.settingsLoadedAt < 15_000) {
      return this.cachedSettings;
    }
    try {
      this.cachedSettings = await this.opts.adminRepo.getSystemSettings();
      this.settingsLoadedAt = Date.now();
    } catch {
      // Retain last known settings if DB temporarily unreachable
    }
    return this.cachedSettings;
  }

  setCachedSettings(next: RuntimeSystemSettings): void {
    this.cachedSettings = next;
    this.settingsLoadedAt = Date.now();
  }

  getRecentLiveEvents(): readonly LiveLogEvent[] {
    return [...this.liveBuffer];
  }

  emitLiveEvent(event: LiveLogEvent): void {
    this.liveBuffer.unshift(event);
    if (this.liveBuffer.length > MAX_LIVE_BUFFER) {
      this.liveBuffer.length = MAX_LIVE_BUFFER;
    }
    this.events.emit('log', event);
  }

  recordHttpRequest(entry: HttpRequestLogInput): void {
    const now = Date.now();
    this.recentReqs.push({ ts: now, status: entry.statusCode, durationMs: entry.durationMs });
    // Trim rolling 5-minute window
    const cutoff = now - 5 * 60_000;
    while (this.recentReqs.length > 0 && (this.recentReqs[0]?.ts ?? 0) < cutoff) {
      this.recentReqs.shift();
    }

    this.httpBuffer.push(entry);
    if (this.httpBuffer.length >= FLUSH_BATCH_SIZE) {
      void this.flush().catch(() => {});
    }

    const level: 'info' | 'warn' | 'error' =
      entry.statusCode >= 500 ? 'error' : entry.statusCode >= 400 ? 'warn' : 'info';

    this.emitLiveEvent({
      id: entry.id,
      kind: entry.statusCode >= 500 ? 'error' : 'http',
      level,
      timestamp: entry.createdAt ?? new Date().toISOString(),
      summary: `${entry.method} ${entry.route} → ${entry.statusCode} (${Math.round(entry.durationMs)}ms)`,
      route: entry.route,
      method: entry.method,
      statusCode: entry.statusCode,
      durationMs: Math.round(entry.durationMs * 100) / 100,
      accountId: entry.accountId,
      metadata: entry.errorCode
        ? { errorCode: entry.errorCode, service: entry.service }
        : { service: entry.service },
    });
  }

  async recordAiUsage(entry: AiUsageLogInput): Promise<void> {
    await this.opts.adminRepo.insertAiUsageLog(entry);
    this.emitLiveEvent({
      id: entry.id,
      kind: 'ai',
      level: entry.status === 'ok' ? 'info' : 'warn',
      timestamp: entry.createdAt ?? new Date().toISOString(),
      summary: `Glance ${entry.kind} (${entry.provider}/${entry.model ?? 'default'}) ${entry.status} · ${Math.round(entry.durationMs)}ms · ~${entry.estTokens} tok`,
      durationMs: entry.durationMs,
      accountId: entry.accountId,
      metadata: {
        kind: entry.kind,
        provider: entry.provider,
        model: entry.model,
        status: entry.status,
        estTokens: entry.estTokens,
        actionCount: entry.actionCount,
      },
    });
  }

  async recordClientEvents(events: readonly UsageEventInput[]): Promise<void> {
    if (events.length === 0) return;
    await this.opts.adminRepo.insertUsageEvents(events);
    for (const ev of events.slice(0, 5)) {
      this.emitLiveEvent({
        id: ev.id,
        kind: ev.eventType === 'client.error' ? 'error' : 'usage',
        level: ev.eventType === 'client.error' ? 'error' : 'info',
        timestamp: ev.createdAt ?? new Date().toISOString(),
        summary: `Client [${ev.surface}] ${ev.eventType}`,
        accountId: ev.accountId,
        metadata: ev.metadata,
      });
    }
  }

  async flush(): Promise<void> {
    if (this.httpBuffer.length === 0) return;
    const batch = this.httpBuffer.splice(0, this.httpBuffer.length);
    try {
      await this.opts.adminRepo.insertHttpRequestLogs(batch);
    } catch {
      // Avoid unbounded growth if DB is down
    }
  }

  private computeRollingStats(): { rpm: number; errorRatePct: number; p95Ms: number } {
    const cutoff = Date.now() - 60_000;
    const lastMin = this.recentReqs.filter((r) => r.ts >= cutoff);
    if (lastMin.length === 0) return { rpm: 0, errorRatePct: 0, p95Ms: 0 };
    const errs = lastMin.filter((r) => r.status >= 400).length;
    const sorted = lastMin.map((r) => r.durationMs).sort((a, b) => a - b);
    const p95Idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
    return {
      rpm: lastMin.length,
      errorRatePct: Math.round((errs / lastMin.length) * 10000) / 100,
      p95Ms: Math.round((sorted[p95Idx] ?? 0) * 100) / 100,
    };
  }

  async readRedisMetrics(): Promise<{
    memBytes: number;
    keys: number;
    hitRatioPct: number;
    opsPerSec: number;
  }> {
    const redis = this.opts.redis;
    if (!redis) {
      return { memBytes: 0, keys: 0, hitRatioPct: 0, opsPerSec: 0 };
    }
    try {
      const [infoMem, infoStats, dbsize] = await Promise.all([
        redis.info('memory'),
        redis.info('stats'),
        redis.dbsize(),
      ]);
      const pickNum = (blob: string, field: string): number => {
        const m = blob.match(new RegExp(`^${field}:(\\d+)`, 'm'));
        return m ? Number(m[1]) : 0;
      };
      const hits = pickNum(infoStats, 'keyspace_hits');
      const misses = pickNum(infoStats, 'keyspace_misses');
      const totalLookups = hits + misses;
      return {
        memBytes: pickNum(infoMem, 'used_memory'),
        keys: dbsize,
        hitRatioPct: totalLookups > 0 ? Math.round((hits / totalLookups) * 10000) / 100 : 100,
        opsPerSec: pickNum(infoStats, 'instantaneous_ops_per_sec'),
      };
    } catch {
      return { memBytes: 0, keys: 0, hitRatioPct: 0, opsPerSec: 0 };
    }
  }

  async collectLiveInfrastructure(): Promise<LiveInfrastructureStats> {
    const [dbOk, redisOk, redisMetrics, counts] = await Promise.all([
      this.opts.checkDb(),
      this.opts.checkRedis(),
      this.readRedisMetrics(),
      this.opts.adminRepo.getOverviewCounts().catch(() => null),
    ]);

    const mem = process.memoryUsage();
    const totalHostMem = os.totalmem();
    const freeHostMem = os.freemem();
    const usedHostMem = Math.max(0, totalHostMem - freeHostMem);
    const loads = os.loadavg();
    const rolling = this.computeRollingStats();
    const lagNs = this.loopMonitor ? this.loopMonitor.mean : 0;
    const lagMs = Number.isFinite(lagNs) ? Math.round((lagNs / 1e6) * 100) / 100 : 0;
    if (this.loopMonitor) this.loopMonitor.reset();

    const toMb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 100) / 100;

    return {
      capturedAt: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      nodeVersion: process.version,
      platform: `${os.type()} ${os.arch()}`,
      hostname: os.hostname(),
      cpuCores: os.cpus().length,
      cpuLoad1m: Math.round((loads[0] ?? 0) * 100) / 100,
      cpuLoad5m: Math.round((loads[1] ?? 0) * 100) / 100,
      cpuLoad15m: Math.round((loads[2] ?? 0) * 100) / 100,
      hostMemTotalMb: toMb(totalHostMem),
      hostMemUsedMb: toMb(usedHostMem),
      hostMemUsedPct: totalHostMem > 0 ? Math.round((usedHostMem / totalHostMem) * 10000) / 100 : 0,
      memRssMb: toMb(mem.rss),
      memHeapUsedMb: toMb(mem.heapUsed),
      memHeapTotalMb: toMb(mem.heapTotal),
      eventLoopLagMs: Math.max(0, lagMs),
      pgStatus: dbOk ? 'ok' : 'error',
      pgActiveConns: counts?.pgActiveConns ?? 0,
      pgDbSizeBytes: counts?.pgDbSizeBytes ?? 0,
      redisStatus: redisOk ? 'ok' : 'error',
      redisMemBytes: redisMetrics.memBytes,
      redisKeys: redisMetrics.keys,
      redisHitRatioPct: redisMetrics.hitRatioPct,
      redisOpsPerSec: redisMetrics.opsPerSec,
      rollingRpm: rolling.rpm,
      rollingErrorRatePct: rolling.errorRatePct,
      rollingP95Ms: rolling.p95Ms,
    };
  }

  async captureAndStoreSnapshot(): Promise<SystemMetricsSnapshot> {
    const live = await this.collectLiveInfrastructure();
    const counts = await this.opts.adminRepo.getOverviewCounts().catch(() => null);
    const snap: SystemMetricsSnapshot = {
      id: newUlid(),
      capturedAt: live.capturedAt,
      cpuLoad1m: live.cpuLoad1m,
      memRssMb: live.memRssMb,
      memHeapUsedMb: live.memHeapUsedMb,
      memHeapTotalMb: live.memHeapTotalMb,
      eventLoopLagMs: live.eventLoopLagMs,
      pgActiveConns: live.pgActiveConns,
      pgDbSizeBytes: live.pgDbSizeBytes,
      redisMemBytes: live.redisMemBytes,
      redisKeys: live.redisKeys,
      activeSessions15m: counts?.activeRefreshSessions ?? 0,
      reqPerMin: live.rollingRpm,
      errorRatePct: live.rollingErrorRatePct,
      p95LatencyMs: live.rollingP95Ms,
    };
    await this.opts.adminRepo.insertSystemSnapshot(snap);
    return snap;
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    _dfStartHr?: bigint;
    _dfAccountId?: string | null;
    _dfDeviceId?: string | null;
    _dfErrorCode?: string | null;
    _dfErrorMessage?: string | null;
  }
  interface FastifyContextConfig {
    /** Keep requests to this route out of the request log, because one alone would say too much. */
    isUnrecorded?: boolean;
  }
}

export function attachTelemetryHooks(
  app: FastifyInstance,
  config: RelayConfig,
  telemetry: TelemetryHub,
  adminRepo: AdminRepository,
): void {
  app.addHook('onRequest', async (request, reply) => {
    request._dfStartHr = process.hrtime.bigint();
    request._dfAccountId = null;
    request._dfDeviceId = null;

    // Lightweight maintenance-mode guard: never block /v1/health, /v1/privacy/manifest, or /v1/admin/*
    const urlPath = request.url.split('?')[0] ?? request.url;
    if (
      !urlPath.startsWith('/v1/admin') &&
      urlPath !== '/v1/health' &&
      urlPath !== '/v1/privacy/manifest' &&
      urlPath !== '/v1/telemetry/web'
    ) {
      const settings = await telemetry.getSettings();
      if (settings.maintenanceMode.enabled) {
        return reply.code(503).send({
          error: {
            code: 'MAINTENANCE_MODE',
            message: settings.maintenanceMode.message,
          },
        });
      }
    }
  });

  app.addHook('onSend', async (request, _reply, payload) => {
    if (typeof payload === 'string' && payload.startsWith('{"error":')) {
      try {
        const parsed = JSON.parse(payload) as { error?: { code?: string; message?: string } };
        if (parsed.error?.code) request._dfErrorCode = parsed.error.code;
        if (parsed.error?.message) request._dfErrorMessage = parsed.error.message;
      } catch {
        // ignore non-JSON payloads
      }
    }
    return payload;
  });

  app.addHook('onResponse', async (request, reply) => {
    const urlPath = request.url.split('?')[0] ?? request.url;
    // Do not recursively log SSE stream or high-frequency admin polling unless it errored
    if (urlPath === '/v1/admin/logs/stream') return;
    if (urlPath === '/v1/telemetry/web') return;
    if (request.routeOptions.config.isUnrecorded) return;
    if (config.messenger && isUnrecordedPath(urlPath)) return;

    const startHr = request._dfStartHr;
    const durationMs = startHr
      ? Number(process.hrtime.bigint() - startHr) / 1e6
      : reply.elapsedTime;

    let accountId = request._dfAccountId ?? null;
    let deviceId = request._dfDeviceId ?? null;

    if (!accountId) {
      const authHeader = request.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        const claims = await verifyAccessToken(
          config.jwtPrivateKey,
          authHeader.slice('Bearer '.length).trim(),
        );
        if (claims) {
          accountId = claims.accountId;
          deviceId = claims.deviceId;
        }
      }
    }

    if (accountId && reply.statusCode < 400) {
      void adminRepo.touchAccountActive(accountId).catch(() => {});
    }

    const routePattern = request.routeOptions?.url || urlPath;
    const contentLen = Number(request.headers['content-length'] ?? 0) || 0;
    const resLen = Number(reply.getHeader('content-length') ?? 0) || 0;

    telemetry.recordHttpRequest({
      id: newUlid(),
      createdAt: new Date().toISOString(),
      service: 'relay',
      method: request.method,
      route: routePattern.slice(0, 160),
      statusCode: reply.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
      accountId,
      deviceId,
      ipHash: hashClientIp(config, request.ip),
      userAgent: String(request.headers['user-agent'] ?? '').slice(0, 240),
      errorCode: request._dfErrorCode ?? null,
      errorMessage: request._dfErrorMessage ?? null,
      reqBytes: contentLen,
      resBytes: resLen,
    });
  });
}

const clientBeaconSchema = z.object({
  sessionKey: z.string().trim().min(4).max(80),
  surface: z.enum(['alpha', 'sentinel', 'gallery', 'inspector']).default('alpha'),
  events: z
    .array(
      z.object({
        eventType: z.string().trim().min(2).max(64),
        durationMs: z.number().min(0).max(86_400_000).optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .min(1)
    .max(30),
});

const webMetricSchema = z.object({
  requests: z
    .array(
      z.object({
        method: z.string().trim().min(1).max(12),
        route: z.string().trim().min(1).max(160),
        statusCode: z.number().int().min(100).max(599),
        durationMs: z.number().min(0).max(600_000),
        userAgent: z.string().max(240).optional(),
        resBytes: z.number().int().min(0).optional(),
      }),
    )
    .max(100)
    .default([]),
  feeds: z
    .array(
      z.object({
        topic: z.string().trim().min(1).max(40),
        source: z.string().trim().min(1).max(120),
        urlHost: z.string().trim().min(1).max(160),
        status: z.enum(['ok', 'error', 'cached']),
        durationMs: z.number().min(0).max(60_000),
        entryCount: z.number().int().min(0).max(200),
        errorMessage: z.string().max(300).nullable().optional(),
      }),
    )
    .max(100)
    .default([]),
});

async function resolveOptionalPrincipal(
  config: RelayConfig,
  request: FastifyRequest,
): Promise<{ accountId: string; deviceId: string } | null> {
  const authHeader = request.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return null;
  const claims = await verifyAccessToken(
    config.jwtPrivateKey,
    authHeader.slice('Bearer '.length).trim(),
  );
  return claims ? { accountId: claims.accountId, deviceId: claims.deviceId } : null;
}

export function registerTelemetryIngestRoutes(
  app: FastifyInstance,
  config: RelayConfig,
  telemetry: TelemetryHub,
  adminRepo: AdminRepository,
): void {
  app.post(
    '/v1/telemetry/events',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const settings = await telemetry.getSettings();
      if (!settings.telemetryControls.clientTelemetryEnabled) {
        return reply.code(202).send({ accepted: 0, disabled: true });
      }

      const parsed = clientBeaconSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_TELEMETRY', message: 'Invalid telemetry event payload.' },
        });
      }

      const principal = await resolveOptionalPrincipal(config, request);
      const nowIso = new Date().toISOString();
      const accepted: UsageEventInput[] = [];

      for (const item of parsed.data.events) {
        if (!ALLOWED_CLIENT_EVENTS.has(item.eventType)) continue;
        accepted.push({
          id: newUlid(),
          createdAt: nowIso,
          accountId: principal?.accountId ?? null,
          deviceId: principal?.deviceId ?? null,
          sessionKey: parsed.data.sessionKey,
          eventType: item.eventType,
          surface: parsed.data.surface,
          durationMs: item.durationMs ?? null,
          metadata: sanitizeMetadata(item.metadata ?? {}),
        });
      }

      if (accepted.length > 0) {
        await telemetry.recordClientEvents(accepted);
        if (principal?.accountId) {
          void adminRepo.touchAccountActive(principal.accountId).catch(() => {});
        }
      }

      return reply.code(202).send({ accepted: accepted.length });
    },
  );

  // Internal bridge for dayflow-web (apps/web/server.mjs) to report web traffic & RSS feed health.
  app.post(
    '/v1/telemetry/web',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const expected = deriveInternalTelemetryToken(config);
      const supplied = String(request.headers['x-dayflow-internal'] ?? '');
      const isLocalLoopback =
        request.ip === '127.0.0.1' || request.ip === '::1' || request.ip === '::ffff:127.0.0.1';
      if (!isLocalLoopback && (!supplied || !constantTimeEqualHex(supplied, expected))) {
        return reply.code(403).send({
          error: { code: 'FORBIDDEN', message: 'Internal telemetry bridge rejected.' },
        });
      }

      const parsed = webMetricSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_PAYLOAD', message: 'Invalid web telemetry payload.' },
        });
      }

      const nowIso = new Date().toISOString();
      for (const reqLog of parsed.data.requests) {
        telemetry.recordHttpRequest({
          id: newUlid(),
          createdAt: nowIso,
          service: 'web',
          method: reqLog.method,
          route: reqLog.route,
          statusCode: reqLog.statusCode,
          durationMs: reqLog.durationMs,
          accountId: null,
          deviceId: null,
          ipHash: null,
          userAgent: reqLog.userAgent ?? '',
          errorCode: reqLog.statusCode >= 400 ? `HTTP_${reqLog.statusCode}` : null,
          errorMessage: null,
          reqBytes: 0,
          resBytes: reqLog.resBytes ?? 0,
        });
      }

      if (parsed.data.feeds.length > 0) {
        const records: FeedHealthLogRecord[] = parsed.data.feeds.map((f) => ({
          id: newUlid(),
          checkedAt: nowIso,
          topic: f.topic,
          source: f.source,
          urlHost: f.urlHost,
          status: f.status,
          durationMs: f.durationMs,
          entryCount: f.entryCount,
          errorMessage: f.errorMessage ?? null,
        }));
        await adminRepo.insertFeedHealthLogs(records);
      }

      return reply.code(202).send({
        ok: true,
        requests: parsed.data.requests.length,
        feeds: parsed.data.feeds.length,
      });
    },
  );
}
