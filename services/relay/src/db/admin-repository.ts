import type { Pool } from 'pg';
import { lockAccountSessions, withAccountTx } from './pool.js';
import {
  type AccountRecord,
  createMemoryRelayStore,
  defaultPreferences,
  type MemoryRelayStore,
} from './repository.js';

export interface AdminCredentialRecord {
  readonly username: string;
  readonly passwordHash: string;
  readonly updatedAt: string;
  readonly createdAt: string;
}

export interface AdminSessionRecord {
  readonly id: string;
  readonly username: string;
  readonly tokenHash: string;
  readonly ipHash: string | null;
  readonly userAgent: string;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
}

export interface AdminAuditRecord {
  readonly id: string;
  readonly adminUsername: string;
  readonly sessionId: string | null;
  readonly action: string;
  readonly targetType: string | null;
  readonly targetId: string | null;
  readonly details: Readonly<Record<string, unknown>>;
  readonly ipHash: string | null;
  readonly createdAt: string;
}

export interface RuntimeSystemSettings {
  readonly maintenanceMode: {
    readonly enabled: boolean;
    readonly message: string;
  };
  readonly authControls: {
    readonly emailAuthEnabled: boolean;
    readonly registrationOpen: boolean;
    readonly oauthGoogle: boolean;
    readonly oauthMicrosoft: boolean;
    readonly oauthGithub: boolean;
    readonly oauthApple: boolean;
  };
  readonly telemetryControls: {
    readonly logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
    readonly retentionDays: number;
    readonly clientTelemetryEnabled: boolean;
  };
  readonly aiGovernance: {
    readonly enabled: boolean;
    readonly ttsEnabled: boolean;
    readonly globalDailyLimit: number;
    readonly perUserDailyLimit: number;
  };
  readonly alertThresholds: {
    readonly errorRatePctWarn: number;
    readonly p95LatencyMsWarn: number;
    readonly failedLoginsPerHourWarn: number;
  };
}

export const DEFAULT_SYSTEM_SETTINGS: RuntimeSystemSettings = {
  maintenanceMode: {
    enabled: false,
    message: 'DayFlow is undergoing scheduled maintenance. Please check back shortly.',
  },
  authControls: {
    emailAuthEnabled: true,
    registrationOpen: true,
    oauthGoogle: true,
    oauthMicrosoft: true,
    oauthGithub: true,
    oauthApple: true,
  },
  telemetryControls: {
    logLevel: 'info',
    retentionDays: 30,
    clientTelemetryEnabled: true,
  },
  aiGovernance: {
    enabled: true,
    ttsEnabled: true,
    globalDailyLimit: 5000,
    perUserDailyLimit: 120,
  },
  alertThresholds: {
    errorRatePctWarn: 5,
    p95LatencyMsWarn: 750,
    failedLoginsPerHourWarn: 15,
  },
};

export interface HttpRequestLogInput {
  readonly id: string;
  readonly createdAt?: string;
  readonly service: 'relay' | 'web';
  readonly method: string;
  readonly route: string;
  readonly statusCode: number;
  readonly durationMs: number;
  readonly accountId: string | null;
  readonly deviceId: string | null;
  readonly ipHash: string | null;
  readonly userAgent: string;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly reqBytes: number;
  readonly resBytes: number;
}

export interface HttpRequestLogRecord extends HttpRequestLogInput {
  readonly createdAt: string;
}

export interface AiUsageLogInput {
  readonly id: string;
  readonly createdAt?: string;
  readonly accountId: string | null;
  readonly deviceId: string | null;
  readonly kind: 'chat' | 'stream' | 'tts' | 'live' | 'stt';
  readonly provider: string;
  readonly model: string | null;
  readonly status: 'ok' | 'error' | 'rate_limited' | 'quota_exceeded';
  readonly durationMs: number;
  readonly inputChars: number;
  readonly outputChars: number;
  readonly estTokens: number;
  readonly actionCount: number;
  readonly errorCode: string | null;
}

export interface AiUsageLogRecord extends AiUsageLogInput {
  readonly createdAt: string;
}

export interface UsageEventInput {
  readonly id: string;
  readonly createdAt?: string;
  readonly accountId: string | null;
  readonly sessionKey: string;
  readonly deviceId: string | null;
  readonly eventType: string;
  readonly surface: string;
  readonly durationMs: number | null;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface UsageEventRecord extends UsageEventInput {
  readonly createdAt: string;
}

export interface SystemMetricsSnapshot {
  readonly id: string;
  readonly capturedAt: string;
  readonly cpuLoad1m: number;
  readonly memRssMb: number;
  readonly memHeapUsedMb: number;
  readonly memHeapTotalMb: number;
  readonly eventLoopLagMs: number;
  readonly pgActiveConns: number;
  readonly pgDbSizeBytes: number;
  readonly redisMemBytes: number;
  readonly redisKeys: number;
  readonly activeSessions15m: number;
  readonly reqPerMin: number;
  readonly errorRatePct: number;
  readonly p95LatencyMs: number;
}

export interface FeedHealthLogRecord {
  readonly id: string;
  readonly checkedAt: string;
  readonly topic: string;
  readonly source: string;
  readonly urlHost: string;
  readonly status: 'ok' | 'error' | 'cached';
  readonly durationMs: number;
  readonly entryCount: number;
  readonly errorMessage: string | null;
}

export interface AdminOverviewCounts {
  readonly totalAccounts: number;
  readonly verifiedAccounts: number;
  readonly suspendedAccounts: number;
  readonly pendingDeletionAccounts: number;
  readonly newAccounts24h: number;
  readonly newAccounts7d: number;
  readonly newAccounts30d: number;
  readonly activeAccounts24h: number;
  readonly activeAccounts7d: number;
  readonly activeAccounts30d: number;
  readonly approvedDevices: number;
  readonly pendingDevices: number;
  readonly revokedDevices: number;
  readonly activeRefreshSessions: number;
  readonly accountsWithPasskeys: number;
  readonly accountsWithTotp: number;
  readonly accountsOnboarded: number;
  readonly oauthBreakdown: Readonly<Record<string, number>>;
  readonly platformBreakdown: Readonly<Record<string, number>>;
  readonly uiModeBreakdown: Readonly<Record<string, number>>;
  readonly pgDbSizeBytes: number;
  readonly pgActiveConns: number;
}

export interface AdminAccountSummary {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly emailVerifiedAt: string | null;
  readonly e2eeEnabled: boolean;
  readonly suspendedAt: string | null;
  readonly suspendedReason: string | null;
  readonly deletionRequestedAt: string | null;
  readonly deletionScheduledFor: string | null;
  readonly lastActiveAt: string | null;
  readonly createdAt: string;
  readonly city: string;
  readonly uiMode: string;
  readonly onboardingDoneAt: string | null;
  readonly interestCount: number;
  readonly approvedDevices: number;
  readonly pendingDevices: number;
  readonly passkeyCount: number;
  readonly totpEnabled: boolean;
  readonly oauthProviders: readonly string[];
  readonly activeSessions: number;
  readonly requests30d: number;
  readonly events30d: number;
  readonly aiCalls30d: number;
  readonly errors30d: number;
}

export interface AdminAccountDetail {
  readonly account: {
    readonly id: string;
    readonly email: string;
    readonly displayName: string;
    readonly emailVerifiedAt: string | null;
    readonly e2eeEnabled: boolean;
    readonly dekKeyVersion: number;
    readonly suspendedAt: string | null;
    readonly suspendedReason: string | null;
    readonly deletionRequestedAt: string | null;
    readonly deletionScheduledFor: string | null;
    readonly lastActiveAt: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
  };
  readonly preferences: {
    readonly uiMode: string;
    readonly tuningCode: string;
    readonly alertPreset: string;
    readonly alertLimit: number;
    readonly quietEnabled: boolean;
    readonly quietStart: string;
    readonly quietEnd: string;
    readonly city: string;
    readonly selectedInterests: readonly string[];
    readonly onboardingDoneAt: string | null;
    readonly updatedAt: string;
  } | null;
  readonly devices: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly platform: string;
    readonly approvalStatus: string;
    readonly approvedByDeviceId: string | null;
    readonly approvedAt: string | null;
    readonly revokedAt: string | null;
    readonly lastSeenAt: string;
    readonly createdAt: string;
  }>;
  readonly passkeys: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly deviceType: string;
    readonly backedUp: boolean;
    readonly counter: number;
    readonly lastUsedAt: string | null;
    readonly createdAt: string;
  }>;
  readonly identities: ReadonlyArray<{
    readonly id: string;
    readonly provider: string;
    readonly providerEmail: string | null;
    readonly emailVerified: boolean;
    readonly createdAt: string;
  }>;
  readonly totp: {
    readonly enabled: boolean;
    readonly verifiedAt: string | null;
    readonly recoveryCodesRemaining: number;
    readonly createdAt: string;
  } | null;
  readonly activeSessionCount: number;
  readonly assistantMemoryBytes: number;
  readonly auditEvents: ReadonlyArray<{
    readonly id: string;
    readonly deviceId: string | null;
    readonly eventType: string;
    readonly ipHash: string | null;
    readonly metadata: Readonly<Record<string, unknown>>;
    readonly createdAt: string;
  }>;
}

export interface TimeSeriesPoint {
  readonly bucket: string;
  readonly total: number;
  readonly errors4xx: number;
  readonly errors5xx: number;
  readonly avgLatencyMs: number;
  readonly p95LatencyMs: number;
}

export interface EndpointStat {
  readonly route: string;
  readonly method: string;
  readonly count: number;
  readonly errorCount: number;
  readonly errorRatePct: number;
  readonly avgLatencyMs: number;
  readonly p95LatencyMs: number;
}

export interface HeatmapCell {
  readonly dayOfWeek: number; // 0 (Sun) - 6 (Sat)
  readonly hour: number; // 0 - 23
  readonly count: number;
}

export interface HttpAnalyticsResult {
  readonly totalRequests: number;
  readonly errorCount4xx: number;
  readonly errorCount5xx: number;
  readonly errorRatePct: number;
  readonly avgLatencyMs: number;
  readonly p50LatencyMs: number;
  readonly p95LatencyMs: number;
  readonly p99LatencyMs: number;
  readonly statusDistribution: Readonly<Record<string, number>>;
  readonly series: readonly TimeSeriesPoint[];
  readonly topEndpoints: readonly EndpointStat[];
  readonly heatmap: readonly HeatmapCell[];
}

export interface AiAnalyticsResult {
  readonly totalCalls: number;
  readonly chatCalls: number;
  readonly streamCalls: number;
  readonly ttsCalls: number;
  readonly errorCalls: number;
  readonly errorRatePct: number;
  readonly totalEstTokens: number;
  readonly avgDurationMs: number;
  readonly p95DurationMs: number;
  readonly totalActionsTriggered: number;
  readonly callsTodayGlobal: number;
  readonly byProvider: ReadonlyArray<{
    readonly provider: string;
    readonly model: string;
    readonly calls: number;
    readonly estTokens: number;
    readonly avgDurationMs: number;
    readonly errors: number;
  }>;
  readonly series: ReadonlyArray<{
    readonly bucket: string;
    readonly calls: number;
    readonly errors: number;
    readonly estTokens: number;
  }>;
  readonly topUsers: ReadonlyArray<{
    readonly accountId: string;
    readonly calls: number;
    readonly estTokens: number;
    readonly errors: number;
  }>;
}

export interface UsageAnalyticsResult {
  readonly totalEvents: number;
  readonly uniqueSessions: number;
  readonly uniqueAccounts: number;
  readonly clientErrors: number;
  readonly byEventType: ReadonlyArray<{ readonly eventType: string; readonly count: number }>;
  readonly bySurface: ReadonlyArray<{ readonly surface: string; readonly count: number }>;
  readonly series: ReadonlyArray<{
    readonly bucket: string;
    readonly events: number;
    readonly uniqueSessions: number;
    readonly clientErrors: number;
  }>;
}

export interface CrossTenantAuditEvent {
  readonly id: string;
  readonly accountId: string;
  readonly accountEmail: string | null;
  readonly accountName: string | null;
  readonly deviceId: string | null;
  readonly eventType: string;
  readonly ipHash: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface TableStat {
  readonly tableName: string;
  readonly approxRows: number;
  readonly totalBytes: number;
}

export interface AdminRepository {
  // Superuser auth & sessions
  getAdminCredential(username: string): Promise<AdminCredentialRecord | null>;
  upsertAdminCredential(username: string, passwordHash: string): Promise<void>;
  createAdminSession(input: {
    readonly id: string;
    readonly username: string;
    readonly tokenHash: string;
    readonly ipHash: string | null;
    readonly userAgent: string;
    readonly expiresAt: Date;
  }): Promise<AdminSessionRecord>;
  getAdminSessionByTokenHash(tokenHash: string): Promise<AdminSessionRecord | null>;
  touchAdminSession(sessionId: string): Promise<void>;
  listAdminSessions(username: string): Promise<readonly AdminSessionRecord[]>;
  revokeAdminSession(sessionId: string): Promise<boolean>;

  // Admin audit trail
  appendAdminAudit(input: {
    readonly id: string;
    readonly adminUsername: string;
    readonly sessionId: string | null;
    readonly action: string;
    readonly targetType: string | null;
    readonly targetId: string | null;
    readonly details: Readonly<Record<string, unknown>>;
    readonly ipHash: string | null;
  }): Promise<void>;
  listAdminAudit(filter: {
    readonly action?: string;
    readonly limit?: number;
    readonly offset?: number;
  }): Promise<{ readonly total: number; readonly items: readonly AdminAuditRecord[] }>;

  // System runtime settings
  getSystemSettings(): Promise<RuntimeSystemSettings>;
  setSystemSetting<K extends keyof RuntimeSystemSettings>(
    key: K,
    value: RuntimeSystemSettings[K],
    updatedBy: string,
  ): Promise<RuntimeSystemSettings>;
  getRawSystemSetting(key: string): Promise<{
    readonly value: unknown;
    readonly updatedAt: string;
    readonly updatedBy: string;
  } | null>;
  setRawSystemSetting(key: string, value: unknown, updatedBy: string): Promise<void>;
  deleteRawSystemSetting(key: string): Promise<void>;

  // HTTP request telemetry
  insertHttpRequestLogs(logs: readonly HttpRequestLogInput[]): Promise<void>;
  queryHttpLogs(filter: {
    readonly search?: string;
    readonly statusClass?: 'all' | '2xx' | '3xx' | '4xx' | '5xx' | 'errors';
    readonly route?: string;
    readonly accountId?: string;
    readonly service?: 'all' | 'relay' | 'web';
    readonly sinceHours?: number;
    readonly limit?: number;
    readonly offset?: number;
  }): Promise<{ readonly total: number; readonly items: readonly HttpRequestLogRecord[] }>;
  getHttpAnalytics(sinceHours: number, accountId?: string): Promise<HttpAnalyticsResult>;

  // AI/Glance & TTS usage
  insertAiUsageLog(log: AiUsageLogInput): Promise<void>;
  queryAiUsageLogs(filter: {
    readonly accountId?: string;
    readonly kind?: 'all' | 'chat' | 'stream' | 'tts';
    readonly status?: string;
    readonly sinceHours?: number;
    readonly limit?: number;
    readonly offset?: number;
  }): Promise<{ readonly total: number; readonly items: readonly AiUsageLogRecord[] }>;
  getAiAnalytics(sinceHours: number, accountId?: string): Promise<AiAnalyticsResult>;
  countAiCallsToday(accountId?: string): Promise<number>;

  // Client usage events
  insertUsageEvents(events: readonly UsageEventInput[]): Promise<void>;
  queryUsageEvents(filter: {
    readonly accountId?: string;
    readonly eventType?: string;
    readonly surface?: string;
    readonly sinceHours?: number;
    readonly limit?: number;
    readonly offset?: number;
  }): Promise<{ readonly total: number; readonly items: readonly UsageEventRecord[] }>;
  getUsageAnalytics(sinceHours: number, accountId?: string): Promise<UsageAnalyticsResult>;

  // System metrics snapshots & DB diagnostics
  insertSystemSnapshot(snapshot: SystemMetricsSnapshot): Promise<void>;
  listSystemSnapshots(
    sinceHours: number,
    limit?: number,
  ): Promise<readonly SystemMetricsSnapshot[]>;
  getTableStats(): Promise<readonly TableStat[]>;

  // Feed health logs
  insertFeedHealthLogs(logs: readonly FeedHealthLogRecord[]): Promise<void>;
  listLatestFeedHealth(): Promise<readonly FeedHealthLogRecord[]>;

  // Cross-tenant user overview & management
  getOverviewCounts(): Promise<AdminOverviewCounts>;
  getIntegrationProviderCounts(): Promise<Readonly<Record<string, number>>>;
  listAccounts(filter: {
    readonly search?: string;
    readonly status?: 'all' | 'active' | 'suspended' | 'deleting' | 'unverified';
    readonly limit?: number;
    readonly offset?: number;
  }): Promise<{ readonly total: number; readonly items: readonly AdminAccountSummary[] }>;
  getAccountDetail(accountId: string): Promise<AdminAccountDetail | null>;
  listCrossTenantAuditEvents(filter: {
    readonly accountId?: string;
    readonly eventType?: string;
    readonly limit?: number;
    readonly offset?: number;
  }): Promise<{ readonly total: number; readonly items: readonly CrossTenantAuditEvent[] }>;
  getUserGrowthSeries(days: number): Promise<
    ReadonlyArray<{
      readonly bucket: string;
      readonly newAccounts: number;
      readonly activeAccounts: number;
    }>
  >;
  updateAccount(
    accountId: string,
    patch: {
      readonly displayName?: string;
      readonly forceVerify?: boolean;
      readonly suspend?: boolean;
      readonly suspendReason?: string;
    },
  ): Promise<{
    readonly id: string;
    readonly email: string;
    readonly displayName: string;
    readonly emailVerifiedAt: string | null;
    readonly suspendedAt: string | null;
    readonly suspendedReason: string | null;
    readonly deletionScheduledFor: string | null;
    readonly updatedAt: string;
  } | null>;
  manageAccountDeletion(
    accountId: string,
    action: 'schedule' | 'cancel' | 'purge',
    scheduledFor?: Date,
  ): Promise<boolean>;
  manageAccountDevice(
    accountId: string,
    deviceId: string,
    action: 'approve' | 'revoke',
  ): Promise<boolean>;
  revokeAllUserSessions(accountId: string): Promise<number>;
  resetSecurityFactor(
    accountId: string,
    kind: 'totp' | 'passkey',
    factorId?: string,
  ): Promise<boolean>;
  touchAccountActive(accountId: string): Promise<void>;

  // Retention / maintenance
  pruneOldTelemetryLogs(retentionDays: number): Promise<{
    readonly httpLogsDeleted: number;
    readonly usageEventsDeleted: number;
    readonly aiLogsDeleted: number;
    readonly snapshotsDeleted: number;
    readonly feedLogsDeleted: number;
  }>;
}

function iso(val: Date | string | null | undefined): string | null {
  if (val === null || val === undefined) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

function isoReq(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : String(val);
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round((sorted[idx] ?? 0) * 100) / 100;
}

function bucketIntervalSql(sinceHours: number): { unit: string; step: string } {
  if (sinceHours <= 48) return { unit: 'hour', step: '1 hour' };
  return { unit: 'day', step: '1 day' };
}

function mergeSettings(
  rawRows: ReadonlyArray<{ key: string; value: unknown }>,
): RuntimeSystemSettings {
  const byKey = new Map(rawRows.map((r) => [r.key, r.value]));
  const pick = <K extends keyof RuntimeSystemSettings>(key: K): RuntimeSystemSettings[K] => {
    const stored = byKey.get(key);
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      return {
        ...DEFAULT_SYSTEM_SETTINGS[key],
        ...(stored as Record<string, unknown>),
      } as RuntimeSystemSettings[K];
    }
    return DEFAULT_SYSTEM_SETTINGS[key];
  };
  return {
    maintenanceMode: pick('maintenanceMode'),
    authControls: pick('authControls'),
    telemetryControls: pick('telemetryControls'),
    aiGovernance: pick('aiGovernance'),
    alertThresholds: pick('alertThresholds'),
  };
}

export function createPostgresAdminRepository(pool: Pool): AdminRepository {
  return {
    async getAdminCredential(username) {
      const res = await pool.query<{
        username: string;
        password_hash: string;
        updated_at: Date;
        created_at: Date;
      }>('SELECT * FROM admin_credentials WHERE username = $1', [username]);
      const r = res.rows[0];
      if (!r) return null;
      return {
        username: r.username,
        passwordHash: r.password_hash,
        updatedAt: isoReq(r.updated_at),
        createdAt: isoReq(r.created_at),
      };
    },

    async upsertAdminCredential(username, passwordHash) {
      await pool.query(
        `INSERT INTO admin_credentials (username, password_hash, updated_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (username) DO UPDATE
           SET password_hash = EXCLUDED.password_hash,
               updated_at = NOW()`,
        [username, passwordHash],
      );
    },

    async createAdminSession(input) {
      const res = await pool.query<{
        id: string;
        username: string;
        token_hash: string;
        ip_hash: string | null;
        user_agent: string;
        created_at: Date;
        last_seen_at: Date;
        expires_at: Date;
        revoked_at: Date | null;
      }>(
        `INSERT INTO admin_sessions (id, username, token_hash, ip_hash, user_agent, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [input.id, input.username, input.tokenHash, input.ipHash, input.userAgent, input.expiresAt],
      );
      const r = res.rows[0];
      if (!r) throw new Error('Failed to create admin session');
      return {
        id: r.id,
        username: r.username,
        tokenHash: r.token_hash,
        ipHash: r.ip_hash,
        userAgent: r.user_agent,
        createdAt: isoReq(r.created_at),
        lastSeenAt: isoReq(r.last_seen_at),
        expiresAt: isoReq(r.expires_at),
        revokedAt: iso(r.revoked_at),
      };
    },

    async getAdminSessionByTokenHash(tokenHash) {
      const res = await pool.query<{
        id: string;
        username: string;
        token_hash: string;
        ip_hash: string | null;
        user_agent: string;
        created_at: Date;
        last_seen_at: Date;
        expires_at: Date;
        revoked_at: Date | null;
      }>('SELECT * FROM admin_sessions WHERE token_hash = $1 LIMIT 1', [tokenHash]);
      const r = res.rows[0];
      if (!r) return null;
      return {
        id: r.id,
        username: r.username,
        tokenHash: r.token_hash,
        ipHash: r.ip_hash,
        userAgent: r.user_agent,
        createdAt: isoReq(r.created_at),
        lastSeenAt: isoReq(r.last_seen_at),
        expiresAt: isoReq(r.expires_at),
        revokedAt: iso(r.revoked_at),
      };
    },

    async touchAdminSession(sessionId) {
      await pool.query('UPDATE admin_sessions SET last_seen_at = NOW() WHERE id = $1', [sessionId]);
    },

    async listAdminSessions(username) {
      const res = await pool.query<{
        id: string;
        username: string;
        token_hash: string;
        ip_hash: string | null;
        user_agent: string;
        created_at: Date;
        last_seen_at: Date;
        expires_at: Date;
        revoked_at: Date | null;
      }>(
        `SELECT * FROM admin_sessions
         WHERE username = $1 AND revoked_at IS NULL AND expires_at > NOW()
         ORDER BY last_seen_at DESC LIMIT 30`,
        [username],
      );
      return res.rows.map((r) => ({
        id: r.id,
        username: r.username,
        tokenHash: r.token_hash,
        ipHash: r.ip_hash,
        userAgent: r.user_agent,
        createdAt: isoReq(r.created_at),
        lastSeenAt: isoReq(r.last_seen_at),
        expiresAt: isoReq(r.expires_at),
        revokedAt: iso(r.revoked_at),
      }));
    },

    async revokeAdminSession(sessionId) {
      const res = await pool.query(
        'UPDATE admin_sessions SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = $1 AND revoked_at IS NULL',
        [sessionId],
      );
      return (res.rowCount ?? 0) > 0;
    },

    async appendAdminAudit(input) {
      await pool.query(
        `INSERT INTO admin_audit_log (id, admin_username, session_id, action, target_type, target_id, details, ip_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [
          input.id,
          input.adminUsername,
          input.sessionId,
          input.action,
          input.targetType,
          input.targetId,
          JSON.stringify(input.details),
          input.ipHash,
        ],
      );
    },

    async listAdminAudit(filter) {
      const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
      const offset = Math.max(filter.offset ?? 0, 0);
      const action = filter.action?.trim() || null;

      const [countRes, rowsRes] = await Promise.all([
        pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM admin_audit_log
           WHERE ($1::text IS NULL OR action ILIKE '%' || $1 || '%')`,
          [action],
        ),
        pool.query<{
          id: string;
          admin_username: string;
          session_id: string | null;
          action: string;
          target_type: string | null;
          target_id: string | null;
          details: Record<string, unknown>;
          ip_hash: string | null;
          created_at: Date;
        }>(
          `SELECT * FROM admin_audit_log
           WHERE ($1::text IS NULL OR action ILIKE '%' || $1 || '%')
           ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
          [action, limit, offset],
        ),
      ]);

      return {
        total: Number(countRes.rows[0]?.cnt ?? '0'),
        items: rowsRes.rows.map((r) => ({
          id: r.id,
          adminUsername: r.admin_username,
          sessionId: r.session_id,
          action: r.action,
          targetType: r.target_type,
          targetId: r.target_id,
          details: r.details ?? {},
          ipHash: r.ip_hash,
          createdAt: isoReq(r.created_at),
        })),
      };
    },

    async getSystemSettings() {
      const res = await pool.query<{ key: string; value: unknown }>(
        'SELECT key, value FROM system_settings',
      );
      return mergeSettings(res.rows);
    },

    async setSystemSetting(key, value, updatedBy) {
      await pool.query(
        `INSERT INTO system_settings (key, value, updated_at, updated_by)
         VALUES ($1, $2::jsonb, NOW(), $3)
         ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value,
               updated_at = NOW(),
               updated_by = EXCLUDED.updated_by`,
        [key, JSON.stringify(value), updatedBy],
      );
      return this.getSystemSettings();
    },

    async getRawSystemSetting(key) {
      const res = await pool.query<{ value: unknown; updated_at: Date; updated_by: string }>(
        'SELECT value, updated_at, updated_by FROM system_settings WHERE key = $1',
        [key],
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        value: row.value,
        updatedAt: isoReq(row.updated_at),
        updatedBy: row.updated_by,
      };
    },

    async setRawSystemSetting(key, value, updatedBy) {
      await pool.query(
        `INSERT INTO system_settings (key, value, updated_at, updated_by)
         VALUES ($1, $2::jsonb, NOW(), $3)
         ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value,
               updated_at = NOW(),
               updated_by = EXCLUDED.updated_by`,
        [key, JSON.stringify(value), updatedBy],
      );
    },

    async deleteRawSystemSetting(key) {
      await pool.query('DELETE FROM system_settings WHERE key = $1', [key]);
    },

    async insertHttpRequestLogs(logs) {
      if (logs.length === 0) return;
      const cols = 14;
      const values: unknown[] = [];
      const placeholders: string[] = [];
      for (let i = 0; i < logs.length; i += 1) {
        const l = logs[i];
        if (!l) continue;
        const base = i * cols;
        placeholders.push(
          `($${base + 1}, COALESCE($${base + 2}::timestamptz, NOW()), $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, $${base + 14}, $${base + 15})`.replace(
            `$${base + 15}`,
            `$${base + 14}`,
          ),
        );
      }
      // Simpler safe parameterized batch insert using UNNEST arrays
      const ids: string[] = [];
      const createdAts: string[] = [];
      const services: string[] = [];
      const methods: string[] = [];
      const routes: string[] = [];
      const statusCodes: number[] = [];
      const durations: number[] = [];
      const accountIds: (string | null)[] = [];
      const deviceIds: (string | null)[] = [];
      const ipHashes: (string | null)[] = [];
      const userAgents: string[] = [];
      const errorCodes: (string | null)[] = [];
      const errorMessages: (string | null)[] = [];
      const reqBytes: number[] = [];
      const resBytes: number[] = [];
      for (const l of logs) {
        ids.push(l.id);
        createdAts.push(l.createdAt ?? new Date().toISOString());
        services.push(l.service);
        methods.push(l.method);
        routes.push(l.route);
        statusCodes.push(l.statusCode);
        durations.push(l.durationMs);
        accountIds.push(l.accountId);
        deviceIds.push(l.deviceId);
        ipHashes.push(l.ipHash);
        userAgents.push(l.userAgent.slice(0, 240));
        errorCodes.push(l.errorCode);
        errorMessages.push(l.errorMessage ? l.errorMessage.slice(0, 400) : null);
        reqBytes.push(l.reqBytes);
        resBytes.push(l.resBytes);
      }
      void values;
      void placeholders;
      await pool.query(
        `INSERT INTO http_request_logs (
           id, created_at, service, method, route, status_code, duration_ms,
           account_id, device_id, ip_hash, user_agent, error_code, error_message,
           req_bytes, res_bytes
         )
         SELECT * FROM UNNEST(
           $1::text[], $2::timestamptz[], $3::text[], $4::text[], $5::text[],
           $6::int[], $7::float8[], $8::text[], $9::text[], $10::text[],
           $11::text[], $12::text[], $13::text[], $14::int[], $15::int[]
         )`,
        [
          ids,
          createdAts,
          services,
          methods,
          routes,
          statusCodes,
          durations,
          accountIds,
          deviceIds,
          ipHashes,
          userAgents,
          errorCodes,
          errorMessages,
          reqBytes,
          resBytes,
        ],
      );
    },

    async queryHttpLogs(filter) {
      const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
      const offset = Math.max(filter.offset ?? 0, 0);
      const sinceHours = Math.min(Math.max(filter.sinceHours ?? 168, 1), 24 * 90);
      const where: string[] = [`created_at >= NOW() - ($1::int * INTERVAL '1 hour')`];
      const params: unknown[] = [sinceHours];
      let idx = 2;

      if (filter.accountId) {
        where.push(`account_id = $${idx++}`);
        params.push(filter.accountId);
      }
      if (filter.route) {
        where.push(`route ILIKE '%' || $${idx++} || '%'`);
        params.push(filter.route);
      }
      if (filter.service && filter.service !== 'all') {
        where.push(`service = $${idx++}`);
        params.push(filter.service);
      }
      if (filter.search?.trim()) {
        where.push(
          `(route ILIKE '%' || $${idx} || '%' OR COALESCE(error_code,'') ILIKE '%' || $${idx} || '%' OR COALESCE(error_message,'') ILIKE '%' || $${idx} || '%' OR COALESCE(account_id,'') ILIKE '%' || $${idx} || '%')`,
        );
        params.push(filter.search.trim());
        idx += 1;
      }
      if (filter.statusClass === '2xx') where.push('status_code BETWEEN 200 AND 299');
      else if (filter.statusClass === '3xx') where.push('status_code BETWEEN 300 AND 399');
      else if (filter.statusClass === '4xx') where.push('status_code BETWEEN 400 AND 499');
      else if (filter.statusClass === '5xx') where.push('status_code >= 500');
      else if (filter.statusClass === 'errors') where.push('status_code >= 400');

      const clause = where.join(' AND ');
      const [countRes, rowsRes] = await Promise.all([
        pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM http_request_logs WHERE ${clause}`,
          params,
        ),
        pool.query<{
          id: string;
          created_at: Date;
          service: 'relay' | 'web';
          method: string;
          route: string;
          status_code: number;
          duration_ms: number;
          account_id: string | null;
          device_id: string | null;
          ip_hash: string | null;
          user_agent: string;
          error_code: string | null;
          error_message: string | null;
          req_bytes: number;
          res_bytes: number;
        }>(
          `SELECT * FROM http_request_logs WHERE ${clause} ORDER BY created_at DESC LIMIT $${idx} OFFSET $${idx + 1}`,
          [...params, limit, offset],
        ),
      ]);

      return {
        total: Number(countRes.rows[0]?.cnt ?? '0'),
        items: rowsRes.rows.map((r) => ({
          id: r.id,
          createdAt: isoReq(r.created_at),
          service: r.service,
          method: r.method,
          route: r.route,
          statusCode: r.status_code,
          durationMs: Math.round(r.duration_ms * 100) / 100,
          accountId: r.account_id,
          deviceId: r.device_id,
          ipHash: r.ip_hash,
          userAgent: r.user_agent,
          errorCode: r.error_code,
          errorMessage: r.error_message,
          reqBytes: r.req_bytes,
          resBytes: r.res_bytes,
        })),
      };
    },

    async getHttpAnalytics(sinceHours, accountId) {
      const hours = Math.min(Math.max(sinceHours, 1), 24 * 90);
      const { unit, step } = bucketIntervalSql(hours);
      const acctFilter = accountId ? 'AND account_id = $2' : '';
      const params: unknown[] = accountId ? [hours, accountId] : [hours];

      const [summaryRes, seriesRes, endpointsRes, heatmapRes] = await Promise.all([
        pool.query<{
          total: string;
          err_4xx: string;
          err_5xx: string;
          s2xx: string;
          s3xx: string;
          avg_ms: number | null;
          p50_ms: number | null;
          p95_ms: number | null;
          p99_ms: number | null;
        }>(
          `SELECT
             COUNT(*)::text AS total,
             COUNT(*) FILTER (WHERE status_code BETWEEN 400 AND 499)::text AS err_4xx,
             COUNT(*) FILTER (WHERE status_code >= 500)::text AS err_5xx,
             COUNT(*) FILTER (WHERE status_code BETWEEN 200 AND 299)::text AS s2xx,
             COUNT(*) FILTER (WHERE status_code BETWEEN 300 AND 399)::text AS s3xx,
             AVG(duration_ms) AS avg_ms,
             percentile_cont(0.50) WITHIN GROUP (ORDER BY duration_ms) AS p50_ms,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95_ms,
             percentile_cont(0.99) WITHIN GROUP (ORDER BY duration_ms) AS p99_ms
           FROM http_request_logs
           WHERE created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}`,
          params,
        ),
        pool.query<{
          bucket: Date;
          total: string;
          err_4xx: string;
          err_5xx: string;
          avg_ms: number | null;
          p95_ms: number | null;
        }>(
          `WITH buckets AS (
             SELECT generate_series(
               date_trunc('${unit}', NOW() - ($1::int * INTERVAL '1 hour')),
               date_trunc('${unit}', NOW()),
               INTERVAL '${step}'
             ) AS bucket
           ),
           agg AS (
             SELECT
               date_trunc('${unit}', created_at) AS bucket,
               COUNT(*)::text AS total,
               COUNT(*) FILTER (WHERE status_code BETWEEN 400 AND 499)::text AS err_4xx,
               COUNT(*) FILTER (WHERE status_code >= 500)::text AS err_5xx,
               AVG(duration_ms) AS avg_ms,
               percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95_ms
             FROM http_request_logs
             WHERE created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}
             GROUP BY 1
           )
           SELECT
             b.bucket,
             COALESCE(a.total, '0') AS total,
             COALESCE(a.err_4xx, '0') AS err_4xx,
             COALESCE(a.err_5xx, '0') AS err_5xx,
             COALESCE(a.avg_ms, 0) AS avg_ms,
             COALESCE(a.p95_ms, 0) AS p95_ms
           FROM buckets b
           LEFT JOIN agg a ON a.bucket = b.bucket
           ORDER BY b.bucket ASC`,
          params,
        ),
        pool.query<{
          route: string;
          method: string;
          cnt: string;
          err_cnt: string;
          avg_ms: number;
          p95_ms: number;
        }>(
          `SELECT
             route,
             method,
             COUNT(*)::text AS cnt,
             COUNT(*) FILTER (WHERE status_code >= 400)::text AS err_cnt,
             AVG(duration_ms) AS avg_ms,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95_ms
           FROM http_request_logs
           WHERE created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}
           GROUP BY route, method
           ORDER BY COUNT(*) DESC
           LIMIT 15`,
          params,
        ),
        pool.query<{ dow: number; hr: number; cnt: string }>(
          `SELECT
             EXTRACT(DOW FROM created_at AT TIME ZONE 'UTC')::int AS dow,
             EXTRACT(HOUR FROM created_at AT TIME ZONE 'UTC')::int AS hr,
             COUNT(*)::text AS cnt
           FROM http_request_logs
           WHERE created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}
           GROUP BY 1, 2`,
          params,
        ),
      ]);

      const s = summaryRes.rows[0];
      const total = Number(s?.total ?? '0');
      const err4 = Number(s?.err_4xx ?? '0');
      const err5 = Number(s?.err_5xx ?? '0');
      const round2 = (n: number | null | undefined) => Math.round((n ?? 0) * 100) / 100;

      return {
        totalRequests: total,
        errorCount4xx: err4,
        errorCount5xx: err5,
        errorRatePct: total > 0 ? round2(((err4 + err5) / total) * 100) : 0,
        avgLatencyMs: round2(s?.avg_ms),
        p50LatencyMs: round2(s?.p50_ms),
        p95LatencyMs: round2(s?.p95_ms),
        p99LatencyMs: round2(s?.p99_ms),
        statusDistribution: {
          '2xx': Number(s?.s2xx ?? '0'),
          '3xx': Number(s?.s3xx ?? '0'),
          '4xx': err4,
          '5xx': err5,
        },
        series: seriesRes.rows.map((r) => ({
          bucket: r.bucket.toISOString(),
          total: Number(r.total),
          errors4xx: Number(r.err_4xx),
          errors5xx: Number(r.err_5xx),
          avgLatencyMs: round2(r.avg_ms),
          p95LatencyMs: round2(r.p95_ms),
        })),
        topEndpoints: endpointsRes.rows.map((r) => {
          const count = Number(r.cnt);
          const errorCount = Number(r.err_cnt);
          return {
            route: r.route,
            method: r.method,
            count,
            errorCount,
            errorRatePct: count > 0 ? round2((errorCount / count) * 100) : 0,
            avgLatencyMs: round2(r.avg_ms),
            p95LatencyMs: round2(r.p95_ms),
          };
        }),
        heatmap: heatmapRes.rows.map((r) => ({
          dayOfWeek: r.dow,
          hour: r.hr,
          count: Number(r.cnt),
        })),
      };
    },

    async insertAiUsageLog(log) {
      await pool.query(
        `INSERT INTO ai_usage_logs (
           id, created_at, account_id, device_id, kind, provider, model, status,
           duration_ms, input_chars, output_chars, est_tokens, action_count, error_code
         ) VALUES ($1, COALESCE($2::timestamptz, NOW()), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          log.id,
          log.createdAt ?? null,
          log.accountId,
          log.deviceId,
          log.kind,
          log.provider,
          log.model,
          log.status,
          log.durationMs,
          log.inputChars,
          log.outputChars,
          log.estTokens,
          log.actionCount,
          log.errorCode,
        ],
      );
    },

    async queryAiUsageLogs(filter) {
      const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
      const offset = Math.max(filter.offset ?? 0, 0);
      const sinceHours = Math.min(Math.max(filter.sinceHours ?? 168, 1), 24 * 90);
      const where: string[] = [`created_at >= NOW() - ($1::int * INTERVAL '1 hour')`];
      const params: unknown[] = [sinceHours];
      let idx = 2;

      if (filter.accountId) {
        where.push(`account_id = $${idx++}`);
        params.push(filter.accountId);
      }
      if (filter.kind && filter.kind !== 'all') {
        where.push(`kind = $${idx++}`);
        params.push(filter.kind);
      }
      if (filter.status && filter.status !== 'all') {
        where.push(`status = $${idx++}`);
        params.push(filter.status);
      }

      const clause = where.join(' AND ');
      const [countRes, rowsRes] = await Promise.all([
        pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM ai_usage_logs WHERE ${clause}`,
          params,
        ),
        pool.query<{
          id: string;
          created_at: Date;
          account_id: string | null;
          device_id: string | null;
          kind: 'chat' | 'stream' | 'tts';
          provider: string;
          model: string | null;
          status: 'ok' | 'error' | 'rate_limited' | 'quota_exceeded';
          duration_ms: number;
          input_chars: number;
          output_chars: number;
          est_tokens: number;
          action_count: number;
          error_code: string | null;
        }>(
          `SELECT * FROM ai_usage_logs WHERE ${clause} ORDER BY created_at DESC LIMIT $${idx} OFFSET $${idx + 1}`,
          [...params, limit, offset],
        ),
      ]);

      return {
        total: Number(countRes.rows[0]?.cnt ?? '0'),
        items: rowsRes.rows.map((r) => ({
          id: r.id,
          createdAt: isoReq(r.created_at),
          accountId: r.account_id,
          deviceId: r.device_id,
          kind: r.kind,
          provider: r.provider,
          model: r.model,
          status: r.status,
          durationMs: Math.round(r.duration_ms * 100) / 100,
          inputChars: r.input_chars,
          outputChars: r.output_chars,
          estTokens: r.est_tokens,
          actionCount: r.action_count,
          errorCode: r.error_code,
        })),
      };
    },

    async getAiAnalytics(sinceHours, accountId) {
      const hours = Math.min(Math.max(sinceHours, 1), 24 * 90);
      const { unit, step } = bucketIntervalSql(hours);
      const acctFilter = accountId ? 'AND account_id = $2' : '';
      const params: unknown[] = accountId ? [hours, accountId] : [hours];

      const [sumRes, provRes, seriesRes, topUsersRes, todayRes] = await Promise.all([
        pool.query<{
          total: string;
          chat_cnt: string;
          stream_cnt: string;
          tts_cnt: string;
          err_cnt: string;
          tokens: string;
          avg_ms: number | null;
          p95_ms: number | null;
          actions: string;
        }>(
          `SELECT
             COUNT(*)::text AS total,
             COUNT(*) FILTER (WHERE kind = 'chat')::text AS chat_cnt,
             COUNT(*) FILTER (WHERE kind = 'stream')::text AS stream_cnt,
             COUNT(*) FILTER (WHERE kind = 'tts')::text AS tts_cnt,
             COUNT(*) FILTER (WHERE status != 'ok')::text AS err_cnt,
             COALESCE(SUM(est_tokens), 0)::text AS tokens,
             AVG(duration_ms) AS avg_ms,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95_ms,
             COALESCE(SUM(action_count), 0)::text AS actions
           FROM ai_usage_logs
           WHERE created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}`,
          params,
        ),
        pool.query<{
          provider: string;
          model: string | null;
          calls: string;
          tokens: string;
          avg_ms: number | null;
          errors: string;
        }>(
          `SELECT
             provider,
             COALESCE(model, 'default') AS model,
             COUNT(*)::text AS calls,
             COALESCE(SUM(est_tokens), 0)::text AS tokens,
             AVG(duration_ms) AS avg_ms,
             COUNT(*) FILTER (WHERE status != 'ok')::text AS errors
           FROM ai_usage_logs
           WHERE created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}
           GROUP BY provider, COALESCE(model, 'default')
           ORDER BY COUNT(*) DESC`,
          params,
        ),
        pool.query<{ bucket: Date; calls: string; errors: string; tokens: string }>(
          `WITH buckets AS (
             SELECT generate_series(
               date_trunc('${unit}', NOW() - ($1::int * INTERVAL '1 hour')),
               date_trunc('${unit}', NOW()),
               INTERVAL '${step}'
             ) AS bucket
           ),
           agg AS (
             SELECT
               date_trunc('${unit}', created_at) AS bucket,
               COUNT(*)::text AS calls,
               COUNT(*) FILTER (WHERE status != 'ok')::text AS errors,
               COALESCE(SUM(est_tokens), 0)::text AS tokens
             FROM ai_usage_logs
             WHERE created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}
             GROUP BY 1
           )
           SELECT
             b.bucket,
             COALESCE(a.calls, '0') AS calls,
             COALESCE(a.errors, '0') AS errors,
             COALESCE(a.tokens, '0') AS tokens
           FROM buckets b
           LEFT JOIN agg a ON a.bucket = b.bucket
           ORDER BY b.bucket ASC`,
          params,
        ),
        pool.query<{ account_id: string; calls: string; tokens: string; errors: string }>(
          `SELECT
             account_id,
             COUNT(*)::text AS calls,
             COALESCE(SUM(est_tokens), 0)::text AS tokens,
             COUNT(*) FILTER (WHERE status != 'ok')::text AS errors
           FROM ai_usage_logs
           WHERE account_id IS NOT NULL
             AND created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}
           GROUP BY account_id
           ORDER BY COUNT(*) DESC
           LIMIT 10`,
          params,
        ),
        pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM ai_usage_logs WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
        ),
      ]);

      const s = sumRes.rows[0];
      const total = Number(s?.total ?? '0');
      const errors = Number(s?.err_cnt ?? '0');
      const round2 = (n: number | null | undefined) => Math.round((n ?? 0) * 100) / 100;

      return {
        totalCalls: total,
        chatCalls: Number(s?.chat_cnt ?? '0'),
        streamCalls: Number(s?.stream_cnt ?? '0'),
        ttsCalls: Number(s?.tts_cnt ?? '0'),
        errorCalls: errors,
        errorRatePct: total > 0 ? round2((errors / total) * 100) : 0,
        totalEstTokens: Number(s?.tokens ?? '0'),
        avgDurationMs: round2(s?.avg_ms),
        p95DurationMs: round2(s?.p95_ms),
        totalActionsTriggered: Number(s?.actions ?? '0'),
        callsTodayGlobal: Number(todayRes.rows[0]?.cnt ?? '0'),
        byProvider: provRes.rows.map((r) => ({
          provider: r.provider,
          model: r.model ?? 'default',
          calls: Number(r.calls),
          estTokens: Number(r.tokens),
          avgDurationMs: round2(r.avg_ms),
          errors: Number(r.errors),
        })),
        series: seriesRes.rows.map((r) => ({
          bucket: r.bucket.toISOString(),
          calls: Number(r.calls),
          errors: Number(r.errors),
          estTokens: Number(r.tokens),
        })),
        topUsers: topUsersRes.rows.map((r) => ({
          accountId: r.account_id,
          calls: Number(r.calls),
          estTokens: Number(r.tokens),
          errors: Number(r.errors),
        })),
      };
    },

    async countAiCallsToday(accountId) {
      const res = accountId
        ? await pool.query<{ cnt: string }>(
            `SELECT COUNT(*)::text AS cnt FROM ai_usage_logs
             WHERE account_id = $1 AND created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
            [accountId],
          )
        : await pool.query<{ cnt: string }>(
            `SELECT COUNT(*)::text AS cnt FROM ai_usage_logs
             WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
          );
      return Number(res.rows[0]?.cnt ?? '0');
    },

    async insertUsageEvents(events) {
      if (events.length === 0) return;
      const ids: string[] = [];
      const createdAts: string[] = [];
      const accountIds: (string | null)[] = [];
      const sessionKeys: string[] = [];
      const deviceIds: (string | null)[] = [];
      const eventTypes: string[] = [];
      const surfaces: string[] = [];
      const durations: (number | null)[] = [];
      const metadatas: string[] = [];

      for (const ev of events) {
        ids.push(ev.id);
        createdAts.push(ev.createdAt ?? new Date().toISOString());
        accountIds.push(ev.accountId);
        sessionKeys.push(ev.sessionKey);
        deviceIds.push(ev.deviceId);
        eventTypes.push(ev.eventType);
        surfaces.push(ev.surface);
        durations.push(ev.durationMs);
        metadatas.push(JSON.stringify(ev.metadata));
      }

      await pool.query(
        `INSERT INTO usage_events (
           id, created_at, account_id, session_key, device_id, event_type, surface, duration_ms, metadata
         )
         SELECT * FROM UNNEST(
           $1::text[], $2::timestamptz[], $3::text[], $4::text[], $5::text[],
           $6::text[], $7::text[], $8::float8[], $9::jsonb[]
         )`,
        [
          ids,
          createdAts,
          accountIds,
          sessionKeys,
          deviceIds,
          eventTypes,
          surfaces,
          durations,
          metadatas,
        ],
      );
    },

    async queryUsageEvents(filter) {
      const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
      const offset = Math.max(filter.offset ?? 0, 0);
      const sinceHours = Math.min(Math.max(filter.sinceHours ?? 168, 1), 24 * 90);
      const where: string[] = [`created_at >= NOW() - ($1::int * INTERVAL '1 hour')`];
      const params: unknown[] = [sinceHours];
      let idx = 2;

      if (filter.accountId) {
        where.push(`account_id = $${idx++}`);
        params.push(filter.accountId);
      }
      if (filter.eventType?.trim()) {
        where.push(`event_type ILIKE '%' || $${idx++} || '%'`);
        params.push(filter.eventType.trim());
      }
      if (filter.surface?.trim()) {
        where.push(`surface = $${idx++}`);
        params.push(filter.surface.trim());
      }

      const clause = where.join(' AND ');
      const [countRes, rowsRes] = await Promise.all([
        pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM usage_events WHERE ${clause}`,
          params,
        ),
        pool.query<{
          id: string;
          created_at: Date;
          account_id: string | null;
          session_key: string;
          device_id: string | null;
          event_type: string;
          surface: string;
          duration_ms: number | null;
          metadata: Record<string, unknown>;
        }>(
          `SELECT * FROM usage_events WHERE ${clause} ORDER BY created_at DESC LIMIT $${idx} OFFSET $${idx + 1}`,
          [...params, limit, offset],
        ),
      ]);

      return {
        total: Number(countRes.rows[0]?.cnt ?? '0'),
        items: rowsRes.rows.map((r) => ({
          id: r.id,
          createdAt: isoReq(r.created_at),
          accountId: r.account_id,
          sessionKey: r.session_key,
          deviceId: r.device_id,
          eventType: r.event_type,
          surface: r.surface,
          durationMs: r.duration_ms,
          metadata: r.metadata ?? {},
        })),
      };
    },

    async getUsageAnalytics(sinceHours, accountId) {
      const hours = Math.min(Math.max(sinceHours, 1), 24 * 90);
      const { unit, step } = bucketIntervalSql(hours);
      const acctFilter = accountId ? 'AND account_id = $2' : '';
      const params: unknown[] = accountId ? [hours, accountId] : [hours];

      const [sumRes, byTypeRes, bySurfaceRes, seriesRes] = await Promise.all([
        pool.query<{ total: string; sessions: string; accounts: string; errors: string }>(
          `SELECT
             COUNT(*)::text AS total,
             COUNT(DISTINCT session_key)::text AS sessions,
             COUNT(DISTINCT account_id)::text AS accounts,
             COUNT(*) FILTER (WHERE event_type = 'client.error')::text AS errors
           FROM usage_events
           WHERE created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}`,
          params,
        ),
        pool.query<{ event_type: string; cnt: string }>(
          `SELECT event_type, COUNT(*)::text AS cnt
           FROM usage_events
           WHERE created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}
           GROUP BY event_type
           ORDER BY COUNT(*) DESC LIMIT 15`,
          params,
        ),
        pool.query<{ surface: string; cnt: string }>(
          `SELECT surface, COUNT(*)::text AS cnt
           FROM usage_events
           WHERE created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}
           GROUP BY surface
           ORDER BY COUNT(*) DESC LIMIT 10`,
          params,
        ),
        pool.query<{ bucket: Date; events: string; sessions: string; errors: string }>(
          `WITH buckets AS (
             SELECT generate_series(
               date_trunc('${unit}', NOW() - ($1::int * INTERVAL '1 hour')),
               date_trunc('${unit}', NOW()),
               INTERVAL '${step}'
             ) AS bucket
           ),
           agg AS (
             SELECT
               date_trunc('${unit}', created_at) AS bucket,
               COUNT(*)::text AS events,
               COUNT(DISTINCT session_key)::text AS sessions,
               COUNT(*) FILTER (WHERE event_type = 'client.error')::text AS errors
             FROM usage_events
             WHERE created_at >= NOW() - ($1::int * INTERVAL '1 hour') ${acctFilter}
             GROUP BY 1
           )
           SELECT
             b.bucket,
             COALESCE(a.events, '0') AS events,
             COALESCE(a.sessions, '0') AS sessions,
             COALESCE(a.errors, '0') AS errors
           FROM buckets b
           LEFT JOIN agg a ON a.bucket = b.bucket
           ORDER BY b.bucket ASC`,
          params,
        ),
      ]);

      const s = sumRes.rows[0];
      return {
        totalEvents: Number(s?.total ?? '0'),
        uniqueSessions: Number(s?.sessions ?? '0'),
        uniqueAccounts: Number(s?.accounts ?? '0'),
        clientErrors: Number(s?.errors ?? '0'),
        byEventType: byTypeRes.rows.map((r) => ({ eventType: r.event_type, count: Number(r.cnt) })),
        bySurface: bySurfaceRes.rows.map((r) => ({ surface: r.surface, count: Number(r.cnt) })),
        series: seriesRes.rows.map((r) => ({
          bucket: r.bucket.toISOString(),
          events: Number(r.events),
          uniqueSessions: Number(r.sessions),
          clientErrors: Number(r.errors),
        })),
      };
    },

    async insertSystemSnapshot(snapshot) {
      await pool.query(
        `INSERT INTO system_metrics_snapshots (
           id, captured_at, cpu_load_1m, mem_rss_mb, mem_heap_used_mb, mem_heap_total_mb,
           event_loop_lag_ms, pg_active_conns, pg_db_size_bytes, redis_mem_bytes, redis_keys,
           active_sessions_15m, req_per_min, error_rate_pct, p95_latency_ms
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          snapshot.id,
          snapshot.capturedAt,
          snapshot.cpuLoad1m,
          snapshot.memRssMb,
          snapshot.memHeapUsedMb,
          snapshot.memHeapTotalMb,
          snapshot.eventLoopLagMs,
          snapshot.pgActiveConns,
          snapshot.pgDbSizeBytes,
          snapshot.redisMemBytes,
          snapshot.redisKeys,
          snapshot.activeSessions15m,
          snapshot.reqPerMin,
          snapshot.errorRatePct,
          snapshot.p95LatencyMs,
        ],
      );
    },

    async listSystemSnapshots(sinceHours, limit = 180) {
      const hours = Math.min(Math.max(sinceHours, 1), 24 * 30);
      const res = await pool.query<{
        id: string;
        captured_at: Date;
        cpu_load_1m: number;
        mem_rss_mb: number;
        mem_heap_used_mb: number;
        mem_heap_total_mb: number;
        event_loop_lag_ms: number;
        pg_active_conns: number;
        pg_db_size_bytes: string;
        redis_mem_bytes: string;
        redis_keys: number;
        active_sessions_15m: number;
        req_per_min: number;
        error_rate_pct: number;
        p95_latency_ms: number;
      }>(
        `SELECT * FROM (
           SELECT * FROM system_metrics_snapshots
           WHERE captured_at >= NOW() - ($1::int * INTERVAL '1 hour')
           ORDER BY captured_at DESC
           LIMIT $2
         ) sub ORDER BY captured_at ASC`,
        [hours, Math.min(Math.max(limit, 10), 720)],
      );
      return res.rows.map((r) => ({
        id: r.id,
        capturedAt: isoReq(r.captured_at),
        cpuLoad1m: r.cpu_load_1m,
        memRssMb: r.mem_rss_mb,
        memHeapUsedMb: r.mem_heap_used_mb,
        memHeapTotalMb: r.mem_heap_total_mb,
        eventLoopLagMs: r.event_loop_lag_ms,
        pgActiveConns: r.pg_active_conns,
        pgDbSizeBytes: Number(r.pg_db_size_bytes),
        redisMemBytes: Number(r.redis_mem_bytes),
        redisKeys: r.redis_keys,
        activeSessions15m: r.active_sessions_15m,
        reqPerMin: r.req_per_min,
        errorRatePct: r.error_rate_pct,
        p95LatencyMs: r.p95_latency_ms,
      }));
    },

    async getTableStats() {
      const res = await pool.query<{ stats: TableStat[] }>('SELECT admin_table_stats() AS stats');
      return res.rows[0]?.stats ?? [];
    },

    async insertFeedHealthLogs(logs) {
      if (logs.length === 0) return;
      const ids: string[] = [];
      const checkedAts: string[] = [];
      const topics: string[] = [];
      const sources: string[] = [];
      const urlHosts: string[] = [];
      const statuses: string[] = [];
      const durations: number[] = [];
      const counts: number[] = [];
      const errors: (string | null)[] = [];
      for (const l of logs) {
        ids.push(l.id);
        checkedAts.push(l.checkedAt);
        topics.push(l.topic);
        sources.push(l.source);
        urlHosts.push(l.urlHost);
        statuses.push(l.status);
        durations.push(l.durationMs);
        counts.push(l.entryCount);
        errors.push(l.errorMessage);
      }
      await pool.query(
        `INSERT INTO feed_health_logs (
           id, checked_at, topic, source, url_host, status, duration_ms, entry_count, error_message
         )
         SELECT * FROM UNNEST(
           $1::text[], $2::timestamptz[], $3::text[], $4::text[], $5::text[],
           $6::text[], $7::float8[], $8::int[], $9::text[]
         )`,
        [ids, checkedAts, topics, sources, urlHosts, statuses, durations, counts, errors],
      );
    },

    async listLatestFeedHealth() {
      const res = await pool.query<{
        id: string;
        checked_at: Date;
        topic: string;
        source: string;
        url_host: string;
        status: 'ok' | 'error' | 'cached';
        duration_ms: number;
        entry_count: number;
        error_message: string | null;
      }>(
        `SELECT DISTINCT ON (source) *
         FROM feed_health_logs
         ORDER BY source, checked_at DESC`,
      );
      return res.rows.map((r) => ({
        id: r.id,
        checkedAt: isoReq(r.checked_at),
        topic: r.topic,
        source: r.source,
        urlHost: r.url_host,
        status: r.status,
        durationMs: Math.round(r.duration_ms * 100) / 100,
        entryCount: r.entry_count,
        errorMessage: r.error_message,
      }));
    },

    async getOverviewCounts() {
      const res = await pool.query<{ counts: AdminOverviewCounts }>(
        'SELECT admin_overview_counts() AS counts',
      );
      const c = res.rows[0]?.counts;
      if (!c) throw new Error('admin_overview_counts returned empty');
      return c;
    },

    async getIntegrationProviderCounts() {
      try {
        const res = await pool.query<{ provider: string; cnt: number }>(
          'SELECT provider, COUNT(*)::int AS cnt FROM account_oauth_tokens GROUP BY provider',
        );
        const counts: Record<string, number> = {};
        for (const row of res.rows) {
          counts[row.provider] = Number(row.cnt) || 0;
        }
        return counts;
      } catch {
        return {};
      }
    },

    async listAccounts(filter) {
      const res = await pool.query<{
        data: { readonly total: number; readonly items: readonly AdminAccountSummary[] };
      }>('SELECT admin_list_accounts($1, $2, $3, $4) AS data', [
        filter.search?.trim() ?? '',
        filter.status ?? 'all',
        Math.min(Math.max(filter.limit ?? 50, 1), 200),
        Math.max(filter.offset ?? 0, 0),
      ]);
      return res.rows[0]?.data ?? { total: 0, items: [] };
    },

    async getAccountDetail(accountId) {
      const res = await pool.query<{ detail: AdminAccountDetail | null }>(
        'SELECT admin_get_account_detail($1) AS detail',
        [accountId],
      );
      return res.rows[0]?.detail ?? null;
    },

    async listCrossTenantAuditEvents(filter) {
      const res = await pool.query<{
        data: { readonly total: number; readonly items: readonly CrossTenantAuditEvent[] };
      }>('SELECT admin_list_audit_events($1, $2, $3, $4) AS data', [
        filter.accountId?.trim() || null,
        filter.eventType?.trim() || null,
        Math.min(Math.max(filter.limit ?? 100, 1), 500),
        Math.max(filter.offset ?? 0, 0),
      ]);
      return res.rows[0]?.data ?? { total: 0, items: [] };
    },

    async getUserGrowthSeries(days) {
      const res = await pool.query<{
        series: ReadonlyArray<{
          readonly bucket: string;
          readonly newAccounts: number;
          readonly activeAccounts: number;
        }>;
      }>('SELECT admin_user_growth_series($1) AS series', [Math.min(Math.max(days, 1), 90)]);
      return res.rows[0]?.series ?? [];
    },

    async updateAccount(accountId, patch) {
      const res = await pool.query<{
        updated: {
          readonly id: string;
          readonly email: string;
          readonly displayName: string;
          readonly emailVerifiedAt: string | null;
          readonly suspendedAt: string | null;
          readonly suspendedReason: string | null;
          readonly deletionScheduledFor: string | null;
          readonly updatedAt: string;
        } | null;
      }>('SELECT admin_update_account($1, $2, $3, $4, $5) AS updated', [
        accountId,
        patch.displayName ?? null,
        patch.forceVerify ?? null,
        patch.suspend ?? null,
        patch.suspendReason ?? null,
      ]);
      return res.rows[0]?.updated ?? null;
    },

    async manageAccountDeletion(accountId, action, scheduledFor) {
      const res = await pool.query<{ res: { ok: boolean } }>(
        'SELECT admin_manage_deletion($1, $2, $3) AS res',
        [accountId, action, scheduledFor ?? null],
      );
      return Boolean(res.rows[0]?.res?.ok);
    },

    async manageAccountDevice(accountId, deviceId, action) {
      return withAccountTx(pool, accountId, async (c) => {
        await lockAccountSessions(c, accountId);
        const res = await c.query<{ ok: boolean }>('SELECT admin_manage_device($1, $2, $3) AS ok', [
          accountId,
          deviceId,
          action,
        ]);
        return Boolean(res.rows[0]?.ok);
      });
    },

    async revokeAllUserSessions(accountId) {
      return withAccountTx(pool, accountId, async (c) => {
        await lockAccountSessions(c, accountId);
        const res = await c.query<{ cnt: number }>('SELECT admin_revoke_all_sessions($1) AS cnt', [
          accountId,
        ]);
        return Number(res.rows[0]?.cnt ?? 0);
      });
    },

    async resetSecurityFactor(accountId, kind, factorId) {
      const res = await pool.query<{ ok: boolean }>(
        'SELECT admin_reset_security_factor($1, $2, $3) AS ok',
        [accountId, kind, factorId ?? null],
      );
      return Boolean(res.rows[0]?.ok);
    },

    async touchAccountActive(accountId) {
      await pool.query('SELECT admin_touch_account_active($1)', [accountId]);
    },

    async pruneOldTelemetryLogs(retentionDays) {
      const days = Math.min(Math.max(Math.floor(retentionDays), 1), 365);
      const [h, u, a, s, f] = await Promise.all([
        pool.query(
          `DELETE FROM http_request_logs WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')`,
          [days],
        ),
        pool.query(
          `DELETE FROM usage_events WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')`,
          [days],
        ),
        pool.query(
          `DELETE FROM ai_usage_logs WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')`,
          [days],
        ),
        pool.query(
          `DELETE FROM system_metrics_snapshots WHERE captured_at < NOW() - ($1::int * INTERVAL '1 day')`,
          [days],
        ),
        pool.query(
          `DELETE FROM feed_health_logs WHERE checked_at < NOW() - ($1::int * INTERVAL '1 day')`,
          [days],
        ),
      ]);
      return {
        httpLogsDeleted: h.rowCount ?? 0,
        usageEventsDeleted: u.rowCount ?? 0,
        aiLogsDeleted: a.rowCount ?? 0,
        snapshotsDeleted: s.rowCount ?? 0,
        feedLogsDeleted: f.rowCount ?? 0,
      };
    },
  };
}

/**
 * In-memory mirror of PostgresAdminRepository for fast deterministic unit & integration tests.
 */
export function createMemoryAdminRepository(
  store: MemoryRelayStore = createMemoryRelayStore(),
): AdminRepository {
  const credentials = new Map<string, AdminCredentialRecord>();
  const sessions = new Map<string, AdminSessionRecord>();
  const adminAudits: AdminAuditRecord[] = [];
  let settings: RuntimeSystemSettings = structuredClone(DEFAULT_SYSTEM_SETTINGS);
  const rawSettings = new Map<string, { value: unknown; updatedAt: string; updatedBy: string }>();
  const httpLogs: HttpRequestLogRecord[] = [];
  const aiLogs: AiUsageLogRecord[] = [];
  const usageEvents: UsageEventRecord[] = [];
  const snapshots: SystemMetricsSnapshot[] = [];
  const feedLogs: FeedHealthLogRecord[] = [];

  const round2 = (n: number) => Math.round(n * 100) / 100;

  function makeBuckets(sinceHours: number): { keys: string[]; bucketOf: (ts: number) => string } {
    const now = Date.now();
    const isHourly = sinceHours <= 48;
    const stepMs = isHourly ? 3600_000 : 86400_000;
    const align = (t: number) => Math.floor(t / stepMs) * stepMs;
    const start = align(now - sinceHours * 3600_000);
    const end = align(now);
    const keys: string[] = [];
    for (let t = start; t <= end; t += stepMs) {
      keys.push(new Date(t).toISOString());
    }
    return {
      keys,
      bucketOf: (ts: number) => new Date(align(ts)).toISOString(),
    };
  }

  return {
    async getAdminCredential(username) {
      return credentials.get(username) ?? null;
    },

    async upsertAdminCredential(username, passwordHash) {
      const now = new Date().toISOString();
      const prev = credentials.get(username);
      credentials.set(username, {
        username,
        passwordHash,
        createdAt: prev?.createdAt ?? now,
        updatedAt: now,
      });
    },

    async createAdminSession(input) {
      const now = new Date().toISOString();
      const rec: AdminSessionRecord = {
        id: input.id,
        username: input.username,
        tokenHash: input.tokenHash,
        ipHash: input.ipHash,
        userAgent: input.userAgent,
        createdAt: now,
        lastSeenAt: now,
        expiresAt: input.expiresAt.toISOString(),
        revokedAt: null,
      };
      sessions.set(rec.id, rec);
      return rec;
    },

    async getAdminSessionByTokenHash(tokenHash) {
      for (const s of sessions.values()) {
        if (s.tokenHash === tokenHash) return s;
      }
      return null;
    },

    async touchAdminSession(sessionId) {
      const cur = sessions.get(sessionId);
      if (cur) sessions.set(sessionId, { ...cur, lastSeenAt: new Date().toISOString() });
    },

    async listAdminSessions(username) {
      const now = Date.now();
      return [...sessions.values()]
        .filter((s) => s.username === username && !s.revokedAt && Date.parse(s.expiresAt) > now)
        .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));
    },

    async revokeAdminSession(sessionId) {
      const cur = sessions.get(sessionId);
      if (!cur || cur.revokedAt) return false;
      sessions.set(sessionId, { ...cur, revokedAt: new Date().toISOString() });
      return true;
    },

    async appendAdminAudit(input) {
      adminAudits.unshift({
        ...input,
        createdAt: new Date().toISOString(),
      });
    },

    async listAdminAudit(filter) {
      const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
      const offset = Math.max(filter.offset ?? 0, 0);
      const needle = filter.action?.trim().toLowerCase() ?? '';
      const filtered = needle
        ? adminAudits.filter((a) => a.action.toLowerCase().includes(needle))
        : adminAudits;
      return { total: filtered.length, items: filtered.slice(offset, offset + limit) };
    },

    async getSystemSettings() {
      return structuredClone(settings);
    },

    async setSystemSetting(key, value) {
      settings = { ...settings, [key]: structuredClone(value) };
      return structuredClone(settings);
    },

    async getRawSystemSetting(key) {
      const entry = rawSettings.get(key);
      if (!entry) return null;
      return {
        value: structuredClone(entry.value),
        updatedAt: entry.updatedAt,
        updatedBy: entry.updatedBy,
      };
    },

    async setRawSystemSetting(key, value, updatedBy) {
      rawSettings.set(key, {
        value: structuredClone(value),
        updatedAt: new Date().toISOString(),
        updatedBy,
      });
    },

    async deleteRawSystemSetting(key) {
      rawSettings.delete(key);
    },

    async insertHttpRequestLogs(logs) {
      for (const l of logs) {
        httpLogs.unshift({ ...l, createdAt: l.createdAt ?? new Date().toISOString() });
      }
      if (httpLogs.length > 20_000) httpLogs.length = 20_000;
    },

    async queryHttpLogs(filter) {
      const sinceMs =
        Date.now() - Math.min(Math.max(filter.sinceHours ?? 168, 1), 24 * 90) * 3600_000;
      const needle = filter.search?.trim().toLowerCase() ?? '';
      const filtered = httpLogs.filter((l) => {
        if (Date.parse(l.createdAt) < sinceMs) return false;
        if (filter.accountId && l.accountId !== filter.accountId) return false;
        if (filter.route && !l.route.toLowerCase().includes(filter.route.toLowerCase()))
          return false;
        if (filter.service && filter.service !== 'all' && l.service !== filter.service)
          return false;
        if (filter.statusClass === '2xx' && (l.statusCode < 200 || l.statusCode >= 300))
          return false;
        if (filter.statusClass === '3xx' && (l.statusCode < 300 || l.statusCode >= 400))
          return false;
        if (filter.statusClass === '4xx' && (l.statusCode < 400 || l.statusCode >= 500))
          return false;
        if (filter.statusClass === '5xx' && l.statusCode < 500) return false;
        if (filter.statusClass === 'errors' && l.statusCode < 400) return false;
        if (needle) {
          const hay =
            `${l.route} ${l.errorCode ?? ''} ${l.errorMessage ?? ''} ${l.accountId ?? ''}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });
      const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
      const offset = Math.max(filter.offset ?? 0, 0);
      return { total: filtered.length, items: filtered.slice(offset, offset + limit) };
    },

    async getHttpAnalytics(sinceHours, accountId) {
      const hours = Math.min(Math.max(sinceHours, 1), 24 * 90);
      const sinceMs = Date.now() - hours * 3600_000;
      const rows = httpLogs.filter(
        (l) => Date.parse(l.createdAt) >= sinceMs && (!accountId || l.accountId === accountId),
      );
      const durations = rows.map((r) => r.durationMs).sort((a, b) => a - b);
      const err4 = rows.filter((r) => r.statusCode >= 400 && r.statusCode < 500).length;
      const err5 = rows.filter((r) => r.statusCode >= 500).length;
      const s2 = rows.filter((r) => r.statusCode >= 200 && r.statusCode < 300).length;
      const s3 = rows.filter((r) => r.statusCode >= 300 && r.statusCode < 400).length;
      const avg =
        durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;

      const { keys, bucketOf } = makeBuckets(hours);
      const byBucket = new Map<string, HttpRequestLogRecord[]>();
      for (const k of keys) byBucket.set(k, []);
      for (const r of rows) {
        const b = bucketOf(Date.parse(r.createdAt));
        const list = byBucket.get(b);
        if (list) list.push(r);
      }

      const byEndpoint = new Map<string, HttpRequestLogRecord[]>();
      const hm = new Map<string, number>();
      for (const r of rows) {
        const ek = `${r.method} ${r.route}`;
        const list = byEndpoint.get(ek) ?? [];
        list.push(r);
        byEndpoint.set(ek, list);
        const d = new Date(r.createdAt);
        const hk = `${d.getUTCDay()}:${d.getUTCHours()}`;
        hm.set(hk, (hm.get(hk) ?? 0) + 1);
      }

      const topEndpoints: EndpointStat[] = [...byEndpoint.entries()]
        .map(([, list]) => {
          const first = list[0];
          const ds = list.map((x) => x.durationMs).sort((a, b) => a - b);
          const errs = list.filter((x) => x.statusCode >= 400).length;
          return {
            route: first?.route ?? '',
            method: first?.method ?? 'GET',
            count: list.length,
            errorCount: errs,
            errorRatePct: round2((errs / list.length) * 100),
            avgLatencyMs: round2(ds.reduce((a, b) => a + b, 0) / ds.length),
            p95LatencyMs: percentile(ds, 95),
          };
        })
        .sort((a, b) => b.count - a.count)
        .slice(0, 15);

      return {
        totalRequests: rows.length,
        errorCount4xx: err4,
        errorCount5xx: err5,
        errorRatePct: rows.length > 0 ? round2(((err4 + err5) / rows.length) * 100) : 0,
        avgLatencyMs: round2(avg),
        p50LatencyMs: percentile(durations, 50),
        p95LatencyMs: percentile(durations, 95),
        p99LatencyMs: percentile(durations, 99),
        statusDistribution: { '2xx': s2, '3xx': s3, '4xx': err4, '5xx': err5 },
        series: keys.map((bucket) => {
          const list = byBucket.get(bucket) ?? [];
          const ds = list.map((x) => x.durationMs).sort((a, b) => a - b);
          return {
            bucket,
            total: list.length,
            errors4xx: list.filter((x) => x.statusCode >= 400 && x.statusCode < 500).length,
            errors5xx: list.filter((x) => x.statusCode >= 500).length,
            avgLatencyMs: ds.length > 0 ? round2(ds.reduce((a, b) => a + b, 0) / ds.length) : 0,
            p95LatencyMs: percentile(ds, 95),
          };
        }),
        topEndpoints,
        heatmap: [...hm.entries()].map(([k, count]) => {
          const [dow, hr] = k.split(':').map(Number);
          return { dayOfWeek: dow ?? 0, hour: hr ?? 0, count };
        }),
      };
    },

    async insertAiUsageLog(log) {
      aiLogs.unshift({ ...log, createdAt: log.createdAt ?? new Date().toISOString() });
    },

    async queryAiUsageLogs(filter) {
      const sinceMs =
        Date.now() - Math.min(Math.max(filter.sinceHours ?? 168, 1), 24 * 90) * 3600_000;
      const filtered = aiLogs.filter((l) => {
        if (Date.parse(l.createdAt) < sinceMs) return false;
        if (filter.accountId && l.accountId !== filter.accountId) return false;
        if (filter.kind && filter.kind !== 'all' && l.kind !== filter.kind) return false;
        if (filter.status && filter.status !== 'all' && l.status !== filter.status) return false;
        return true;
      });
      const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
      const offset = Math.max(filter.offset ?? 0, 0);
      return { total: filtered.length, items: filtered.slice(offset, offset + limit) };
    },

    async getAiAnalytics(sinceHours, accountId) {
      const hours = Math.min(Math.max(sinceHours, 1), 24 * 90);
      const sinceMs = Date.now() - hours * 3600_000;
      const rows = aiLogs.filter(
        (l) => Date.parse(l.createdAt) >= sinceMs && (!accountId || l.accountId === accountId),
      );
      const durations = rows.map((r) => r.durationMs).sort((a, b) => a - b);
      const errors = rows.filter((r) => r.status !== 'ok').length;
      const todayStart = new Date();
      todayStart.setUTCHours(0, 0, 0, 0);
      const callsTodayGlobal = aiLogs.filter(
        (l) => Date.parse(l.createdAt) >= todayStart.getTime(),
      ).length;

      const byProv = new Map<string, AiUsageLogRecord[]>();
      const byUser = new Map<string, { calls: number; estTokens: number; errors: number }>();
      for (const r of rows) {
        const pk = `${r.provider}::${r.model ?? 'default'}`;
        const list = byProv.get(pk) ?? [];
        list.push(r);
        byProv.set(pk, list);
        if (r.accountId) {
          const cur = byUser.get(r.accountId) ?? { calls: 0, estTokens: 0, errors: 0 };
          cur.calls += 1;
          cur.estTokens += r.estTokens;
          if (r.status !== 'ok') cur.errors += 1;
          byUser.set(r.accountId, cur);
        }
      }

      const { keys, bucketOf } = makeBuckets(hours);
      const byBucket = new Map<string, AiUsageLogRecord[]>();
      for (const k of keys) byBucket.set(k, []);
      for (const r of rows) {
        const list = byBucket.get(bucketOf(Date.parse(r.createdAt)));
        if (list) list.push(r);
      }

      return {
        totalCalls: rows.length,
        chatCalls: rows.filter((r) => r.kind === 'chat').length,
        streamCalls: rows.filter((r) => r.kind === 'stream').length,
        ttsCalls: rows.filter((r) => r.kind === 'tts').length,
        errorCalls: errors,
        errorRatePct: rows.length > 0 ? round2((errors / rows.length) * 100) : 0,
        totalEstTokens: rows.reduce((a, b) => a + b.estTokens, 0),
        avgDurationMs:
          durations.length > 0
            ? round2(durations.reduce((a, b) => a + b, 0) / durations.length)
            : 0,
        p95DurationMs: percentile(durations, 95),
        totalActionsTriggered: rows.reduce((a, b) => a + b.actionCount, 0),
        callsTodayGlobal,
        byProvider: [...byProv.entries()].map(([pk, list]) => {
          const [provider, model] = pk.split('::');
          return {
            provider: provider ?? 'none',
            model: model ?? 'default',
            calls: list.length,
            estTokens: list.reduce((a, b) => a + b.estTokens, 0),
            avgDurationMs: round2(list.reduce((a, b) => a + b.durationMs, 0) / list.length),
            errors: list.filter((x) => x.status !== 'ok').length,
          };
        }),
        series: keys.map((bucket) => {
          const list = byBucket.get(bucket) ?? [];
          return {
            bucket,
            calls: list.length,
            errors: list.filter((x) => x.status !== 'ok').length,
            estTokens: list.reduce((a, b) => a + b.estTokens, 0),
          };
        }),
        topUsers: [...byUser.entries()]
          .map(([acctId, stat]) => ({ accountId: acctId, ...stat }))
          .sort((a, b) => b.calls - a.calls)
          .slice(0, 10),
      };
    },

    async countAiCallsToday(accountId) {
      const todayStart = new Date();
      todayStart.setUTCHours(0, 0, 0, 0);
      return aiLogs.filter(
        (l) =>
          Date.parse(l.createdAt) >= todayStart.getTime() &&
          (!accountId || l.accountId === accountId),
      ).length;
    },

    async insertUsageEvents(events) {
      for (const ev of events) {
        usageEvents.unshift({ ...ev, createdAt: ev.createdAt ?? new Date().toISOString() });
      }
      if (usageEvents.length > 20_000) usageEvents.length = 20_000;
    },

    async queryUsageEvents(filter) {
      const sinceMs =
        Date.now() - Math.min(Math.max(filter.sinceHours ?? 168, 1), 24 * 90) * 3600_000;
      const filtered = usageEvents.filter((e) => {
        if (Date.parse(e.createdAt) < sinceMs) return false;
        if (filter.accountId && e.accountId !== filter.accountId) return false;
        if (filter.eventType && !e.eventType.toLowerCase().includes(filter.eventType.toLowerCase()))
          return false;
        if (filter.surface && e.surface !== filter.surface) return false;
        return true;
      });
      const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
      const offset = Math.max(filter.offset ?? 0, 0);
      return { total: filtered.length, items: filtered.slice(offset, offset + limit) };
    },

    async getUsageAnalytics(sinceHours, accountId) {
      const hours = Math.min(Math.max(sinceHours, 1), 24 * 90);
      const sinceMs = Date.now() - hours * 3600_000;
      const rows = usageEvents.filter(
        (e) => Date.parse(e.createdAt) >= sinceMs && (!accountId || e.accountId === accountId),
      );
      const byType = new Map<string, number>();
      const bySurf = new Map<string, number>();
      const uniqSess = new Set<string>();
      const uniqAcct = new Set<string>();
      for (const r of rows) {
        byType.set(r.eventType, (byType.get(r.eventType) ?? 0) + 1);
        bySurf.set(r.surface, (bySurf.get(r.surface) ?? 0) + 1);
        uniqSess.add(r.sessionKey);
        if (r.accountId) uniqAcct.add(r.accountId);
      }

      const { keys, bucketOf } = makeBuckets(hours);
      const byBucket = new Map<string, UsageEventRecord[]>();
      for (const k of keys) byBucket.set(k, []);
      for (const r of rows) {
        const list = byBucket.get(bucketOf(Date.parse(r.createdAt)));
        if (list) list.push(r);
      }

      return {
        totalEvents: rows.length,
        uniqueSessions: uniqSess.size,
        uniqueAccounts: uniqAcct.size,
        clientErrors: rows.filter((r) => r.eventType === 'client.error').length,
        byEventType: [...byType.entries()]
          .map(([eventType, count]) => ({ eventType, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 15),
        bySurface: [...bySurf.entries()]
          .map(([surface, count]) => ({ surface, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 10),
        series: keys.map((bucket) => {
          const list = byBucket.get(bucket) ?? [];
          return {
            bucket,
            events: list.length,
            uniqueSessions: new Set(list.map((x) => x.sessionKey)).size,
            clientErrors: list.filter((x) => x.eventType === 'client.error').length,
          };
        }),
      };
    },

    async insertSystemSnapshot(snapshot) {
      snapshots.push(snapshot);
      if (snapshots.length > 720) snapshots.shift();
    },

    async listSystemSnapshots(sinceHours, limit = 180) {
      const sinceMs = Date.now() - Math.min(Math.max(sinceHours, 1), 24 * 30) * 3600_000;
      return snapshots.filter((s) => Date.parse(s.capturedAt) >= sinceMs).slice(-limit);
    },

    async getTableStats() {
      return [
        {
          tableName: 'accounts',
          approxRows: store.accounts.size,
          totalBytes: store.accounts.size * 512,
        },
        {
          tableName: 'devices',
          approxRows: store.devices.size,
          totalBytes: store.devices.size * 256,
        },
        {
          tableName: 'http_request_logs',
          approxRows: httpLogs.length,
          totalBytes: httpLogs.length * 320,
        },
        {
          tableName: 'usage_events',
          approxRows: usageEvents.length,
          totalBytes: usageEvents.length * 240,
        },
        { tableName: 'ai_usage_logs', approxRows: aiLogs.length, totalBytes: aiLogs.length * 256 },
        {
          tableName: 'audit_events',
          approxRows: store.audits.length,
          totalBytes: store.audits.length * 256,
        },
        {
          tableName: 'admin_audit_log',
          approxRows: adminAudits.length,
          totalBytes: adminAudits.length * 256,
        },
      ];
    },

    async insertFeedHealthLogs(logs) {
      for (const l of logs) feedLogs.unshift(l);
      if (feedLogs.length > 2000) feedLogs.length = 2000;
    },

    async listLatestFeedHealth() {
      const seen = new Set<string>();
      const out: FeedHealthLogRecord[] = [];
      for (const l of feedLogs) {
        if (!seen.has(l.source)) {
          seen.add(l.source);
          out.push(l);
        }
      }
      return out;
    },

    async getOverviewCounts() {
      const now = Date.now();
      const accts = [...store.accounts.values()];
      const devs = [...store.devices.values()];
      const oauthBreakdown: Record<string, number> = {};
      for (const id of store.identities) {
        oauthBreakdown[id.provider] = (oauthBreakdown[id.provider] ?? 0) + 1;
      }
      const platformBreakdown: Record<string, number> = {};
      for (const d of devs) {
        if (d.approvalStatus !== 'revoked') {
          platformBreakdown[d.platform] = (platformBreakdown[d.platform] ?? 0) + 1;
        }
      }
      const uiModeBreakdown: Record<string, number> = {};
      let onboarded = 0;
      for (const p of store.preferences.values()) {
        uiModeBreakdown[p.uiMode] = (uiModeBreakdown[p.uiMode] ?? 0) + 1;
        if (p.onboardingDoneAt) onboarded += 1;
      }
      const activeWithin = (a: AccountRecord, hours: number) =>
        Math.max(Date.parse(a.lastActiveAt ?? a.createdAt), Date.parse(a.updatedAt)) >=
        now - hours * 3600_000;

      return {
        totalAccounts: accts.length,
        verifiedAccounts: accts.filter((a) => a.emailVerifiedAt !== null).length,
        suspendedAccounts: accts.filter((a) => a.suspendedAt !== null).length,
        pendingDeletionAccounts: accts.filter((a) => a.deletionScheduledFor !== null).length,
        newAccounts24h: accts.filter((a) => Date.parse(a.createdAt) >= now - 24 * 3600_000).length,
        newAccounts7d: accts.filter((a) => Date.parse(a.createdAt) >= now - 7 * 86400_000).length,
        newAccounts30d: accts.filter((a) => Date.parse(a.createdAt) >= now - 30 * 86400_000).length,
        activeAccounts24h: accts.filter((a) => activeWithin(a, 24)).length,
        activeAccounts7d: accts.filter((a) => activeWithin(a, 24 * 7)).length,
        activeAccounts30d: accts.filter((a) => activeWithin(a, 24 * 30)).length,
        approvedDevices: devs.filter((d) => d.approvalStatus === 'approved').length,
        pendingDevices: devs.filter((d) => d.approvalStatus === 'pending').length,
        revokedDevices: devs.filter((d) => d.approvalStatus === 'revoked').length,
        activeRefreshSessions: [...store.refreshSessions.values()].filter(
          (s) => !s.revokedAt && !s.rotatedAt && Date.parse(s.expiresAt) > now,
        ).length,
        accountsWithPasskeys: new Set([...store.passkeys.values()].map((p) => p.accountId)).size,
        accountsWithTotp: [...store.totpFactors.values()].filter((t) => t.verifiedAt !== null)
          .length,
        accountsOnboarded: onboarded,
        oauthBreakdown,
        platformBreakdown,
        uiModeBreakdown,
        pgDbSizeBytes: 0,
        pgActiveConns: 0,
      };
    },

    async getIntegrationProviderCounts() {
      const counts: Record<string, number> = {};
      for (const rec of store.oauthTokens.values()) {
        counts[rec.provider] = (counts[rec.provider] ?? 0) + 1;
      }
      return counts;
    },

    async listAccounts(filter) {
      const needle = filter.search?.trim().toLowerCase() ?? '';
      const status = filter.status ?? 'all';
      const since30d = Date.now() - 30 * 86400_000;
      const now = Date.now();

      const all: AdminAccountSummary[] = [...store.accounts.values()]
        .filter((a) => {
          if (
            needle &&
            !a.email.toLowerCase().includes(needle) &&
            !a.displayName.toLowerCase().includes(needle) &&
            !a.id.toLowerCase().includes(needle)
          ) {
            return false;
          }
          if (status === 'active' && (a.suspendedAt !== null || a.deletionScheduledFor !== null))
            return false;
          if (status === 'suspended' && a.suspendedAt === null) return false;
          if (status === 'deleting' && a.deletionScheduledFor === null) return false;
          if (status === 'unverified' && a.emailVerifiedAt !== null) return false;
          return true;
        })
        .map((a) => {
          const prefs = store.preferences.get(a.id) ?? defaultPreferences(a.id, a.createdAt);
          const devs = [...store.devices.values()].filter((d) => d.accountId === a.id);
          const pks = [...store.passkeys.values()].filter((p) => p.accountId === a.id);
          const totp = store.totpFactors.get(a.id);
          const oauths = [
            ...new Set(store.identities.filter((i) => i.accountId === a.id).map((i) => i.provider)),
          ];
          const activeSessions = [...store.refreshSessions.values()].filter(
            (s) =>
              s.accountId === a.id && !s.revokedAt && !s.rotatedAt && Date.parse(s.expiresAt) > now,
          ).length;
          const acctHttp = httpLogs.filter(
            (h) => h.accountId === a.id && Date.parse(h.createdAt) >= since30d,
          );
          return {
            id: a.id,
            email: a.email,
            displayName: a.displayName,
            emailVerifiedAt: a.emailVerifiedAt,
            e2eeEnabled: a.e2eeEnabled,
            suspendedAt: a.suspendedAt,
            suspendedReason: a.suspendedReason,
            deletionRequestedAt: a.deletionRequestedAt,
            deletionScheduledFor: a.deletionScheduledFor,
            lastActiveAt: a.lastActiveAt ?? a.updatedAt,
            createdAt: a.createdAt,
            city: prefs.city,
            uiMode: prefs.uiMode,
            onboardingDoneAt: prefs.onboardingDoneAt,
            interestCount: prefs.selectedInterests.length,
            approvedDevices: devs.filter((d) => d.approvalStatus === 'approved').length,
            pendingDevices: devs.filter((d) => d.approvalStatus === 'pending').length,
            passkeyCount: pks.length,
            totpEnabled: Boolean(totp?.verifiedAt),
            oauthProviders: oauths,
            activeSessions,
            requests30d: acctHttp.length,
            events30d: usageEvents.filter(
              (u) => u.accountId === a.id && Date.parse(u.createdAt) >= since30d,
            ).length,
            aiCalls30d: aiLogs.filter(
              (al) => al.accountId === a.id && Date.parse(al.createdAt) >= since30d,
            ).length,
            errors30d: acctHttp.filter((h) => h.statusCode >= 400).length,
          };
        })
        .sort(
          (a, b) =>
            Date.parse(b.lastActiveAt ?? b.createdAt) - Date.parse(a.lastActiveAt ?? a.createdAt),
        );

      const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
      const offset = Math.max(filter.offset ?? 0, 0);
      return { total: all.length, items: all.slice(offset, offset + limit) };
    },

    async getAccountDetail(accountId) {
      const a = store.accounts.get(accountId);
      if (!a) return null;
      const now = Date.now();
      const prefs = store.preferences.get(accountId) ?? null;
      const totp = store.totpFactors.get(accountId);
      const mem = store.assistantMemory.get(accountId);
      return {
        account: {
          id: a.id,
          email: a.email,
          displayName: a.displayName,
          emailVerifiedAt: a.emailVerifiedAt,
          e2eeEnabled: a.e2eeEnabled,
          dekKeyVersion: a.dekKeyVersion,
          suspendedAt: a.suspendedAt,
          suspendedReason: a.suspendedReason,
          deletionRequestedAt: a.deletionRequestedAt,
          deletionScheduledFor: a.deletionScheduledFor,
          lastActiveAt: a.lastActiveAt,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
        },
        preferences: prefs
          ? {
              uiMode: prefs.uiMode,
              tuningCode: prefs.tuningCode,
              alertPreset: prefs.alertPreset,
              alertLimit: prefs.alertLimit,
              quietEnabled: prefs.quietEnabled,
              quietStart: prefs.quietStart,
              quietEnd: prefs.quietEnd,
              city: prefs.city,
              selectedInterests: prefs.selectedInterests,
              onboardingDoneAt: prefs.onboardingDoneAt,
              updatedAt: prefs.updatedAt,
            }
          : null,
        devices: [...store.devices.values()]
          .filter((d) => d.accountId === accountId)
          .sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt)),
        passkeys: [...store.passkeys.values()]
          .filter((p) => p.accountId === accountId)
          .map((p) => ({
            id: p.id,
            label: p.label,
            deviceType: p.deviceType,
            backedUp: p.backedUp,
            counter: p.counter,
            lastUsedAt: p.lastUsedAt,
            createdAt: p.createdAt,
          })),
        identities: store.identities
          .filter((i) => i.accountId === accountId)
          .map((i) => ({
            id: i.id,
            provider: i.provider,
            providerEmail: i.providerEmail,
            emailVerified: i.emailVerified,
            createdAt: i.createdAt,
          })),
        totp: totp
          ? {
              enabled: totp.verifiedAt !== null,
              verifiedAt: totp.verifiedAt,
              recoveryCodesRemaining: totp.recoveryHashes.length,
              createdAt: totp.createdAt,
            }
          : null,
        activeSessionCount: [...store.refreshSessions.values()].filter(
          (s) =>
            s.accountId === accountId &&
            !s.revokedAt &&
            !s.rotatedAt &&
            Date.parse(s.expiresAt) > now,
        ).length,
        assistantMemoryBytes: mem ? mem.ciphertext.byteLength : 0,
        auditEvents: store.audits
          .filter((e) => e.accountId === accountId)
          .slice(0, 100)
          .map((e) => ({
            id: e.id,
            deviceId: e.deviceId,
            eventType: e.eventType,
            ipHash: e.ipHash,
            metadata: e.metadata,
            createdAt: e.createdAt,
          })),
      };
    },

    async listCrossTenantAuditEvents(filter) {
      const needle = filter.eventType?.trim().toLowerCase() ?? '';
      const filtered = store.audits.filter((e) => {
        if (filter.accountId && e.accountId !== filter.accountId) return false;
        if (needle && !e.eventType.toLowerCase().includes(needle)) return false;
        return true;
      });
      const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
      const offset = Math.max(filter.offset ?? 0, 0);
      return {
        total: filtered.length,
        items: filtered.slice(offset, offset + limit).map((e) => {
          const acct = store.accounts.get(e.accountId);
          return {
            id: e.id,
            accountId: e.accountId,
            accountEmail: acct?.email ?? null,
            accountName: acct?.displayName ?? null,
            deviceId: e.deviceId,
            eventType: e.eventType,
            ipHash: e.ipHash,
            metadata: e.metadata,
            createdAt: e.createdAt,
          };
        }),
      };
    },

    async getUserGrowthSeries(days) {
      const clamped = Math.min(Math.max(days, 1), 90);
      const { keys, bucketOf } = makeBuckets(clamped * 24);
      const newMap = new Map<string, number>();
      const activeMap = new Map<string, Set<string>>();
      for (const k of keys) {
        newMap.set(k, 0);
        activeMap.set(k, new Set());
      }
      for (const a of store.accounts.values()) {
        const b = bucketOf(Date.parse(a.createdAt));
        if (newMap.has(b)) newMap.set(b, (newMap.get(b) ?? 0) + 1);
      }
      for (const h of httpLogs) {
        if (!h.accountId) continue;
        const b = bucketOf(Date.parse(h.createdAt));
        activeMap.get(b)?.add(h.accountId);
      }
      for (const u of usageEvents) {
        if (!u.accountId) continue;
        const b = bucketOf(Date.parse(u.createdAt));
        activeMap.get(b)?.add(u.accountId);
      }
      for (const e of store.audits) {
        const b = bucketOf(Date.parse(e.createdAt));
        activeMap.get(b)?.add(e.accountId);
      }
      return keys.map((bucket) => ({
        bucket,
        newAccounts: newMap.get(bucket) ?? 0,
        activeAccounts: activeMap.get(bucket)?.size ?? 0,
      }));
    },

    async updateAccount(accountId, patch) {
      const cur = store.accounts.get(accountId);
      if (!cur) return null;
      const now = new Date().toISOString();
      const next: AccountRecord = {
        ...cur,
        displayName: patch.displayName?.trim() ? patch.displayName.trim() : cur.displayName,
        emailVerifiedAt: patch.forceVerify ? (cur.emailVerifiedAt ?? now) : cur.emailVerifiedAt,
        suspendedAt:
          patch.suspend === true
            ? (cur.suspendedAt ?? now)
            : patch.suspend === false
              ? null
              : cur.suspendedAt,
        suspendedReason:
          patch.suspend === true
            ? (patch.suspendReason ?? cur.suspendedReason ?? 'Suspended by administrator')
            : patch.suspend === false
              ? null
              : cur.suspendedReason,
        updatedAt: now,
      };
      store.accounts.set(accountId, next);
      if (patch.suspend === true) {
        for (const [sid, s] of store.refreshSessions.entries()) {
          if (s.accountId === accountId && !s.revokedAt) {
            store.refreshSessions.set(sid, { ...s, revokedAt: now });
          }
        }
      }
      return {
        id: next.id,
        email: next.email,
        displayName: next.displayName,
        emailVerifiedAt: next.emailVerifiedAt,
        suspendedAt: next.suspendedAt,
        suspendedReason: next.suspendedReason,
        deletionScheduledFor: next.deletionScheduledFor,
        updatedAt: next.updatedAt,
      };
    },

    async manageAccountDeletion(accountId, action, scheduledFor) {
      const cur = store.accounts.get(accountId);
      if (!cur) return false;
      const now = new Date().toISOString();
      if (action === 'schedule') {
        const target = scheduledFor ?? new Date(Date.now() + 30 * 86400_000);
        store.accounts.set(accountId, {
          ...cur,
          deletionRequestedAt: now,
          deletionScheduledFor: target.toISOString(),
          updatedAt: now,
        });
        return true;
      }
      if (action === 'cancel') {
        store.accounts.set(accountId, {
          ...cur,
          deletionRequestedAt: null,
          deletionScheduledFor: null,
          updatedAt: now,
        });
        return true;
      }
      if (action === 'purge') {
        store.accounts.delete(accountId);
        store.preferences.delete(accountId);
        store.totpFactors.delete(accountId);
        store.assistantMemory.delete(accountId);
        for (const [id, d] of store.devices.entries()) {
          if (d.accountId === accountId) store.devices.delete(id);
        }
        for (const [id, p] of store.passkeys.entries()) {
          if (p.accountId === accountId) store.passkeys.delete(id);
        }
        for (const [id, s] of store.refreshSessions.entries()) {
          if (s.accountId === accountId) store.refreshSessions.delete(id);
        }
        return true;
      }
      return false;
    },

    async manageAccountDevice(accountId, deviceId, action) {
      const cur = store.devices.get(deviceId);
      if (!cur || cur.accountId !== accountId) return false;
      const now = new Date().toISOString();
      if (action === 'approve' && cur.approvalStatus === 'pending') {
        store.devices.set(deviceId, {
          ...cur,
          approvalStatus: 'approved',
          approvedAt: now,
          lastSeenAt: now,
        });
        return true;
      }
      if (action === 'revoke' && cur.approvalStatus !== 'revoked') {
        store.devices.set(deviceId, { ...cur, approvalStatus: 'revoked', revokedAt: now });
        for (const [sid, s] of store.refreshSessions.entries()) {
          if (s.accountId === accountId && s.deviceId === deviceId && !s.revokedAt) {
            store.refreshSessions.set(sid, { ...s, revokedAt: now });
          }
        }
        return true;
      }
      return false;
    },

    async revokeAllUserSessions(accountId) {
      const now = new Date().toISOString();
      let count = 0;
      for (const [sid, s] of store.refreshSessions.entries()) {
        if (s.accountId === accountId && !s.revokedAt) {
          store.refreshSessions.set(sid, { ...s, revokedAt: now });
          count += 1;
        }
      }
      return count;
    },

    async resetSecurityFactor(accountId, kind, factorId) {
      if (kind === 'totp') return store.totpFactors.delete(accountId);
      if (kind === 'passkey' && factorId) {
        const cur = store.passkeys.get(factorId);
        if (!cur || cur.accountId !== accountId) return false;
        return store.passkeys.delete(factorId);
      }
      return false;
    },

    async touchAccountActive(accountId) {
      const cur = store.accounts.get(accountId);
      if (cur) {
        store.accounts.set(accountId, { ...cur, lastActiveAt: new Date().toISOString() });
      }
    },

    async pruneOldTelemetryLogs(retentionDays) {
      const cutoff = Date.now() - Math.max(1, retentionDays) * 86400_000;
      const pruneArr = <T extends { createdAt?: string; capturedAt?: string; checkedAt?: string }>(
        arr: T[],
        key: 'createdAt' | 'capturedAt' | 'checkedAt',
      ): number => {
        const before = arr.length;
        for (let i = arr.length - 1; i >= 0; i -= 1) {
          const ts = arr[i]?.[key];
          if (ts && Date.parse(ts) < cutoff) arr.splice(i, 1);
        }
        return before - arr.length;
      };
      return {
        httpLogsDeleted: pruneArr(httpLogs, 'createdAt'),
        usageEventsDeleted: pruneArr(usageEvents, 'createdAt'),
        aiLogsDeleted: pruneArr(aiLogs, 'createdAt'),
        snapshotsDeleted: pruneArr(snapshots, 'capturedAt'),
        feedLogsDeleted: pruneArr(feedLogs, 'checkedAt'),
      };
    },
  };
}
