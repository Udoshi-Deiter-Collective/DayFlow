/**
 * Typed client for the DayFlow Relay Administration API (/v1/admin/*).
 * Uses HttpOnly session cookies (`credentials: 'include'`) exclusively.
 */

export type TimeRange = '24h' | '7d' | '30d';

export interface AdminIdentity {
  readonly username: string;
  readonly role: 'superuser';
  readonly sessionId: string;
  readonly usingCustomPassword?: boolean;
  readonly passwordUpdatedAt?: string | null;
  readonly expiresAt?: string;
}

export interface SystemAlert {
  readonly id: string;
  readonly severity: 'critical' | 'warning' | 'info';
  readonly title: string;
  readonly detail: string;
  readonly metric?: string;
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
  readonly dayOfWeek: number;
  readonly hour: number;
  readonly count: number;
}

export interface HttpAnalytics {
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

export interface UsageAnalytics {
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

export interface AiAnalytics {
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

export interface SuiteProviderHealth {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly mode: string;
  readonly configured: boolean;
  readonly connectedAccounts: number;
  readonly requests: number;
  readonly errorRatePct: number;
}

export type AdminOAuthProviderId =
  'google' | 'microsoft' | 'slack' | 'github' | 'dropbox' | 'spotify';

export interface AdminOAuthProviderSummary {
  readonly id: AdminOAuthProviderId;
  readonly name: string;
  readonly category: string;
  readonly scopesHint: string;
  readonly configured: boolean;
  readonly source: 'admin' | 'env' | 'none';
  readonly envConfigured: boolean;
  readonly adminConfigured: boolean;
  readonly clientId: string | null;
  readonly tenant: string | null;
  readonly hasSecret: boolean;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
  readonly connectedAccounts: number;
  readonly hubCallbackUri: string;
  readonly authCallbackUri: string | null;
  readonly consoleUrl: string;
  readonly consoleLabel: string;
}

export interface OAuthIntegrationsResponse {
  readonly publicUrl: string;
  readonly providers: readonly AdminOAuthProviderSummary[];
}

export interface OverviewResponse {
  readonly range: TimeRange;
  readonly generatedAt: string;
  readonly healthScore: number;
  readonly alerts: readonly SystemAlert[];
  readonly counts: AdminOverviewCounts;
  readonly http: HttpAnalytics;
  readonly usage: UsageAnalytics;
  readonly ai: AiAnalytics;
  readonly userGrowth: ReadonlyArray<{
    readonly bucket: string;
    readonly newAccounts: number;
    readonly activeAccounts: number;
  }>;
  readonly infrastructure: LiveInfrastructureStats;
  readonly topUsers: readonly AdminAccountSummary[];
  readonly suiteProviders?: readonly SuiteProviderHealth[];
  readonly settingsSummary: {
    readonly maintenanceEnabled: boolean;
    readonly logLevel: string;
    readonly aiProvider: string;
    readonly aiModel: string | null;
    readonly ttsProvider: string;
  };
}

export interface HttpLogItem {
  readonly id: string;
  readonly createdAt: string;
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

export interface UsageEventItem {
  readonly id: string;
  readonly createdAt: string;
  readonly accountId: string | null;
  readonly sessionKey: string;
  readonly deviceId: string | null;
  readonly eventType: string;
  readonly surface: string;
  readonly durationMs: number | null;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface AdminAiConfigSummary {
  readonly configured: boolean;
  readonly provider: 'none' | 'anthropic' | 'gemini' | 'openai' | 'ollama';
  readonly source: 'admin' | 'admin_disabled' | 'env' | 'none';
  readonly adminOverrideActive: boolean;
  readonly envConfigured: boolean;
  readonly hasApiKey: boolean;
  readonly model: string | null;
  readonly proModel: string | null;
  readonly liveModel: string | null;
  readonly ttsModel: string | null;
  readonly ttsVoice: string;
  readonly searchGrounding: boolean;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
}

export interface AiLogItem {
  readonly id: string;
  readonly createdAt: string;
  readonly accountId: string | null;
  readonly deviceId: string | null;
  readonly kind: 'chat' | 'stream' | 'tts';
  readonly provider: string;
  readonly model: string | null;
  readonly status: string;
  readonly durationMs: number;
  readonly inputChars: number;
  readonly outputChars: number;
  readonly estTokens: number;
  readonly actionCount: number;
  readonly errorCode: string | null;
}

export interface AuditLogItem {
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

export interface AdminAuditItem {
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

export interface UserDetailResponse {
  readonly range: TimeRange;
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
  readonly telemetry: {
    readonly http: HttpAnalytics;
    readonly usage: UsageAnalytics;
    readonly ai: AiAnalytics;
    readonly recentHttp: readonly HttpLogItem[];
    readonly recentUsage: readonly UsageEventItem[];
    readonly recentAi: readonly AiLogItem[];
  };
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

export interface SystemHealthResponse {
  readonly live: LiveInfrastructureStats;
  readonly snapshots: ReadonlyArray<{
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
  }>;
  readonly tableStats: ReadonlyArray<{
    readonly tableName: string;
    readonly approxRows: number;
    readonly totalBytes: number;
  }>;
  readonly settings: RuntimeSystemSettings;
  readonly config: {
    readonly bind: string;
    readonly port: number;
    readonly isLocalOnlyBind: boolean;
    readonly publicUrl: string;
    readonly webOrigin: string;
    readonly allowOrigins: readonly string[];
    readonly trustProxy: number;
    readonly envLogLevel: string;
    readonly activeLogLevel: string;
    readonly emailAuthEnvEnabled: boolean;
    readonly smtpFrom: string;
    readonly oauthConfigured: Readonly<Record<string, boolean>>;
    readonly ai: {
      readonly provider: string;
      readonly model: string | null;
      readonly apiKeyConfigured: boolean;
    };
    readonly tts: {
      readonly provider: string;
      readonly voice: string | null;
      readonly apiKeyConfigured: boolean;
    };
  };
}

export interface AiOverviewResponse {
  readonly range: TimeRange;
  readonly provider: string;
  readonly model: string | null;
  readonly ttsProvider: string;
  readonly ttsVoice: string | null;
  readonly governance: RuntimeSystemSettings['aiGovernance'];
  readonly analytics: AiAnalytics;
  readonly recentCalls: readonly AiLogItem[];
}

export interface FeedsOverviewResponse {
  readonly webStatus: {
    readonly reachable: boolean;
    readonly cacheSize?: number;
    readonly totalPublishers?: number;
    readonly publishers?: ReadonlyArray<{
      readonly topic: string;
      readonly source: string;
      readonly beat: string;
      readonly urlHost: string;
      readonly local: string | null;
      readonly cached: boolean;
      readonly lastStatus: string;
      readonly lastDurationMs: number;
      readonly lastEntryCount: number;
      readonly lastCheckedAt: string | null;
      readonly lastError: string | null;
    }>;
  };
  readonly history: ReadonlyArray<{
    readonly id: string;
    readonly checkedAt: string;
    readonly topic: string;
    readonly source: string;
    readonly urlHost: string;
    readonly status: 'ok' | 'error' | 'cached';
    readonly durationMs: number;
    readonly entryCount: number;
    readonly errorMessage: string | null;
  }>;
}

export interface AdminSessionItem {
  readonly id: string;
  readonly username: string;
  readonly ipHash: string | null;
  readonly userAgent: string;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  readonly expiresAt: string;
  readonly isCurrent: boolean;
}

export class AdminApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.code = code;
  }
}

export async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, {
    ...init,
    credentials: 'include',
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
  });
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const errObj = (payload as { error?: { code?: string; message?: string } } | null)?.error;
    throw new AdminApiError(
      res.status,
      errObj?.code ?? `HTTP_${res.status}`,
      errObj?.message ?? `Request failed (${res.status})`,
    );
  }
  return payload as T;
}

export const adminApi = {
  me: () => requestJson<{ authenticated: boolean; admin: AdminIdentity }>('/v1/admin/auth/me'),
  login: (username: string, password: string) =>
    requestJson<{ authenticated: boolean; admin: AdminIdentity }>('/v1/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => requestJson<{ ok: boolean }>('/v1/admin/auth/logout', { method: 'POST' }),
  changePassword: (currentPassword: string, newPassword: string) =>
    requestJson<{ ok: boolean; updatedAt: string }>('/v1/admin/auth/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  listAdminSessions: () =>
    requestJson<{ sessions: readonly AdminSessionItem[] }>('/v1/admin/auth/sessions'),
  revokeAdminSession: (sessionId: string) =>
    requestJson<{ ok: boolean }>(`/v1/admin/auth/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),

  overview: (range: TimeRange) =>
    requestJson<OverviewResponse>(`/v1/admin/overview?range=${encodeURIComponent(range)}`),

  listUsers: (params: { search?: string; status?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.status) qs.set('status', params.status);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.offset) qs.set('offset', String(params.offset));
    return requestJson<{ total: number; items: readonly AdminAccountSummary[] }>(
      `/v1/admin/users?${qs.toString()}`,
    );
  },

  getUserDetail: (id: string, range: TimeRange) =>
    requestJson<UserDetailResponse>(
      `/v1/admin/users/${encodeURIComponent(id)}?range=${encodeURIComponent(range)}`,
    ),

  updateUser: (
    id: string,
    patch: {
      displayName?: string;
      forceVerify?: boolean;
      suspend?: boolean;
      suspendReason?: string;
    },
  ) =>
    requestJson<{ account: unknown }>(`/v1/admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  revokeUserSessions: (id: string) =>
    requestJson<{ ok: boolean; revokedCount: number }>(
      `/v1/admin/users/${encodeURIComponent(id)}/revoke-sessions`,
      { method: 'POST' },
    ),

  approveUserDevice: (userId: string, deviceId: string) =>
    requestJson<{ ok: boolean }>(
      `/v1/admin/users/${encodeURIComponent(userId)}/devices/${encodeURIComponent(deviceId)}/approve`,
      { method: 'POST' },
    ),

  revokeUserDevice: (userId: string, deviceId: string) =>
    requestJson<{ ok: boolean }>(
      `/v1/admin/users/${encodeURIComponent(userId)}/devices/${encodeURIComponent(deviceId)}`,
      { method: 'DELETE' },
    ),

  resetUserTotp: (userId: string) =>
    requestJson<{ ok: boolean }>(`/v1/admin/users/${encodeURIComponent(userId)}/totp`, {
      method: 'DELETE',
    }),

  removeUserPasskey: (userId: string, passkeyId: string) =>
    requestJson<{ ok: boolean }>(
      `/v1/admin/users/${encodeURIComponent(userId)}/passkeys/${encodeURIComponent(passkeyId)}`,
      { method: 'DELETE' },
    ),

  manageUserDeletion: (userId: string, action: 'schedule' | 'cancel' | 'purge', graceDays = 30) =>
    requestJson<{ ok: boolean; action: string }>(
      `/v1/admin/users/${encodeURIComponent(userId)}/deletion`,
      { method: 'POST', body: JSON.stringify({ action, graceDays }) },
    ),

  exportUserData: (userId: string) =>
    requestJson<Record<string, unknown>>(`/v1/admin/users/${encodeURIComponent(userId)}/export`, {
      method: 'POST',
    }),

  systemHealth: (range: TimeRange) =>
    requestJson<SystemHealthResponse>(`/v1/admin/system/health?range=${encodeURIComponent(range)}`),

  updateSettings: (patch: Partial<RuntimeSystemSettings>) =>
    requestJson<{ settings: RuntimeSystemSettings }>('/v1/admin/system/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  oauthIntegrations: () => requestJson<OAuthIntegrationsResponse>('/v1/admin/integrations/oauth'),

  saveOAuthIntegration: (
    provider: AdminOAuthProviderId,
    payload: { clientId: string; clientSecret?: string; tenant?: string },
  ) =>
    requestJson<{
      ok: boolean;
      provider: AdminOAuthProviderSummary | null;
      providers: readonly AdminOAuthProviderSummary[];
    }>(`/v1/admin/integrations/oauth/${encodeURIComponent(provider)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  clearOAuthIntegration: (provider: AdminOAuthProviderId) =>
    requestJson<{
      ok: boolean;
      cleared: boolean;
      provider: AdminOAuthProviderSummary | null;
      providers: readonly AdminOAuthProviderSummary[];
    }>(`/v1/admin/integrations/oauth/${encodeURIComponent(provider)}`, {
      method: 'DELETE',
    }),

  aiCredentials: () => requestJson<{ ai: AdminAiConfigSummary }>('/v1/admin/ai/credentials'),

  saveAiCredentials: (payload: {
    mode: 'gemini' | 'disabled';
    geminiApiKey?: string;
    model?: string;
    proModel?: string;
    ttsVoice?: string;
    searchGrounding?: boolean;
    verify?: boolean;
  }) =>
    requestJson<{ ok: boolean; ai: AdminAiConfigSummary }>('/v1/admin/ai/credentials', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  revertAiCredentials: () =>
    requestJson<{ ok: boolean; cleared: boolean; ai: AdminAiConfigSummary }>(
      '/v1/admin/ai/credentials',
      { method: 'DELETE' },
    ),

  captureSnapshot: () =>
    requestJson<{ snapshot: unknown }>('/v1/admin/system/actions/snapshot', { method: 'POST' }),
  flushRedis: () =>
    requestJson<{ ok: boolean; deletedKeys: number }>('/v1/admin/system/actions/flush-redis', {
      method: 'POST',
    }),
  flushRss: () =>
    requestJson<{ ok: boolean; cleared: number; webReachable: boolean }>(
      '/v1/admin/system/actions/flush-rss',
      { method: 'POST' },
    ),
  pruneLogs: (retentionDays?: number) =>
    requestJson<{
      ok: boolean;
      retentionDays: number;
      httpLogsDeleted: number;
      usageEventsDeleted: number;
      aiLogsDeleted: number;
      snapshotsDeleted: number;
      feedLogsDeleted: number;
    }>('/v1/admin/system/actions/prune-logs', {
      method: 'POST',
      body: JSON.stringify(retentionDays ? { retentionDays } : {}),
    }),

  logsHttp: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return requestJson<{ total: number; items: readonly HttpLogItem[] }>(
      `/v1/admin/logs/http?${qs.toString()}`,
    );
  },

  logsAudit: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return requestJson<{ total: number; items: readonly AuditLogItem[] }>(
      `/v1/admin/logs/audit?${qs.toString()}`,
    );
  },

  logsUsage: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return requestJson<{ total: number; items: readonly UsageEventItem[] }>(
      `/v1/admin/logs/usage?${qs.toString()}`,
    );
  },

  logsAi: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return requestJson<{ total: number; items: readonly AiLogItem[] }>(
      `/v1/admin/logs/ai?${qs.toString()}`,
    );
  },

  logsAdminAudit: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return requestJson<{ total: number; items: readonly AdminAuditItem[] }>(
      `/v1/admin/logs/admin-audit?${qs.toString()}`,
    );
  },

  aiOverview: (range: TimeRange) =>
    requestJson<AiOverviewResponse>(`/v1/admin/ai/overview?range=${encodeURIComponent(range)}`),

  feedsOverview: () => requestJson<FeedsOverviewResponse>('/v1/admin/feeds/overview'),
  probeFeeds: () =>
    requestJson<{ ok: boolean; probed: number; okCount: number; errorCount: number }>(
      '/v1/admin/feeds/probe',
      { method: 'POST' },
    ),

  privacyManifest: () => requestJson<Record<string, unknown>>('/v1/privacy/manifest'),
};
