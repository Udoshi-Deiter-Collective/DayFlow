import type { JSX } from 'react';
import type { OverviewResponse } from '../api';
import {
  ActivityHeatmap,
  formatBytes,
  formatCompact,
  formatDuration,
  formatRelativeTime,
  KpiSparkCard,
  RankedBarList,
  StackedBarChart,
  TimeSeriesChart,
} from '../charts/AdminCharts';

export interface OverviewPanelProps {
  readonly data: OverviewResponse | null;
  readonly loading: boolean;
  readonly onSelectUser: (accountId: string) => void;
  readonly onNavigate: (tab: string) => void;
}

export function OverviewPanel({
  data,
  loading,
  onSelectUser,
  onNavigate,
}: OverviewPanelProps): JSX.Element {
  if (loading && !data) {
    return (
      <section className="adm-panel">
        <p className="adm-empty">Loading executive telemetry and system KPIs…</p>
      </section>
    );
  }
  if (!data) {
    return (
      <section className="adm-panel">
        <p className="adm-empty">Unable to load overview data.</p>
      </section>
    );
  }

  const {
    counts,
    http,
    usage,
    ai,
    userGrowth,
    infrastructure,
    topUsers,
    alerts,
    healthScore,
    suiteProviders,
  } = data;

  const healthTone = healthScore >= 90 ? 'good' : healthScore >= 70 ? 'warning' : 'critical';
  const errTone =
    http.errorRatePct >= 10 ? 'critical' : http.errorRatePct >= 3 ? 'warning' : 'good';
  const latTone =
    http.p95LatencyMs >= 750 ? 'critical' : http.p95LatencyMs >= 300 ? 'warning' : 'good';

  const passkeyPct =
    counts.totalAccounts > 0
      ? Math.round((counts.accountsWithPasskeys / counts.totalAccounts) * 100)
      : 0;
  const totpPct =
    counts.totalAccounts > 0
      ? Math.round((counts.accountsWithTotp / counts.totalAccounts) * 100)
      : 0;
  const onboardPct =
    counts.totalAccounts > 0
      ? Math.round((counts.accountsOnboarded / counts.totalAccounts) * 100)
      : 0;

  const statusItems = [
    {
      id: '2xx',
      label: '2xx Success',
      value: http.statusDistribution['2xx'] ?? 0,
      color: 'var(--df-status-good)',
    },
    {
      id: '3xx',
      label: '3xx Redirect / 304',
      value: http.statusDistribution['3xx'] ?? 0,
      color: 'var(--df-cat-1)',
    },
    {
      id: '4xx',
      label: '4xx Client Error',
      value: http.statusDistribution['4xx'] ?? 0,
      color: 'var(--df-status-warning)',
    },
    {
      id: '5xx',
      label: '5xx Server Error',
      value: http.statusDistribution['5xx'] ?? 0,
      color: 'var(--df-status-critical)',
    },
  ];

  const oauthItems = Object.entries(counts.oauthBreakdown).map(([provider, count]) => ({
    id: provider,
    label: provider.charAt(0).toUpperCase() + provider.slice(1),
    value: count,
  }));

  const platformItems = Object.entries(counts.platformBreakdown).map(([platform, count]) => ({
    id: platform,
    label: platform.toUpperCase(),
    value: count,
  }));

  return (
    <>
      {alerts.length > 0 && (
        <section className="adm-alert-stack" aria-label="Active system alerts">
          {alerts.map((al) => (
            <div key={al.id} className={`adm-alert adm-alert--${al.severity}`}>
              <div>
                <strong>{al.title}</strong> — {al.detail}
              </div>
              {al.metric && (
                <span className="df-badge df-badge--neutral adm-mono">{al.metric}</span>
              )}
            </div>
          ))}
        </section>
      )}

      {/* ── Hero KPI Strip ── */}
      <div className="adm-kpi-grid adm-kpi-grid--3">
        <KpiSparkCard
          label="System Health"
          value={`${healthScore}/100`}
          status={healthTone}
          statusLabel={healthScore >= 90 ? 'Healthy' : healthScore >= 70 ? 'Degraded' : 'Attention'}
          subtext={`PG: ${infrastructure.pgStatus.toUpperCase()} · Redis: ${infrastructure.redisStatus.toUpperCase()} · Loop ${infrastructure.eventLoopLagMs}ms`}
          sparkData={http.series.map((p) => Math.max(0, 100 - p.errors5xx * 10))}
          colorVar="var(--df-status-good)"
          onClick={() => onNavigate('infrastructure')}
        />

        <KpiSparkCard
          label="Active Users (DAU / Total)"
          value={`${formatCompact(counts.activeAccounts24h)} / ${formatCompact(counts.totalAccounts)}`}
          status="good"
          statusLabel={`+${counts.newAccounts7d} (7d)`}
          subtext={`WAU ${counts.activeAccounts7d} · MAU ${counts.activeAccounts30d} · ${counts.suspendedAccounts} suspended`}
          sparkData={userGrowth.map((p) => p.activeAccounts)}
          colorVar="var(--df-cat-1)"
          onClick={() => onNavigate('users')}
        />

        <KpiSparkCard
          label={`HTTP Requests (${data.range})`}
          value={formatCompact(http.totalRequests)}
          status="neutral"
          statusLabel={`${infrastructure.rollingRpm} rpm`}
          subtext={`${formatCompact(usage.totalEvents)} client beacons · ${usage.uniqueSessions} sessions`}
          sparkData={http.series.map((p) => p.total)}
          colorVar="var(--df-cat-3)"
          onClick={() => onNavigate('logs')}
        />

        <KpiSparkCard
          label="Error Rate (4xx + 5xx)"
          value={`${http.errorRatePct}%`}
          status={errTone}
          statusLabel={`${http.errorCount5xx} 5xx`}
          subtext={`${http.errorCount4xx} 4xx · ${usage.clientErrors} client JS errors`}
          sparkData={http.series.map((p) => p.errors4xx + p.errors5xx)}
          colorVar="var(--df-status-critical)"
          onClick={() => onNavigate('logs')}
        />

        <KpiSparkCard
          label="API Latency (P95)"
          value={formatDuration(http.p95LatencyMs)}
          status={latTone}
          statusLabel={`P50 ${formatDuration(http.p50LatencyMs)}`}
          subtext={`Avg ${formatDuration(http.avgLatencyMs)} · P99 ${formatDuration(http.p99LatencyMs)}`}
          sparkData={http.series.map((p) => p.p95LatencyMs)}
          colorVar="var(--df-cat-4)"
          onClick={() => onNavigate('infrastructure')}
        />

        <KpiSparkCard
          label={`Glance AI & TTS (${data.range})`}
          value={formatCompact(ai.totalCalls)}
          status={ai.errorCalls > 0 ? 'warning' : 'good'}
          statusLabel={`${ai.callsTodayGlobal} today`}
          subtext={`~${formatCompact(ai.totalEstTokens)} tokens · ${ai.totalActionsTriggered} actions · ${data.settingsSummary.aiProvider}`}
          sparkData={ai.series.map((p) => p.calls)}
          colorVar="var(--df-cat-7)"
          onClick={() => onNavigate('ai-feeds')}
        />
      </div>

      {/* ── Primary Time-Series Row ── */}
      <div className="adm-grid-2">
        <TimeSeriesChart
          title="API Request Volume & Errors"
          subtitle={`Total requests, 4xx, and 5xx errors across the ${data.range} window`}
          buckets={http.series.map((p) => p.bucket)}
          series={[
            {
              id: 'total',
              label: 'Requests',
              color: 'var(--df-cat-1)',
              values: http.series.map((p) => p.total),
              area: true,
            },
            {
              id: 'err4',
              label: '4xx',
              color: 'var(--df-status-warning)',
              values: http.series.map((p) => p.errors4xx),
            },
            {
              id: 'err5',
              label: '5xx',
              color: 'var(--df-status-critical)',
              values: http.series.map((p) => p.errors5xx),
            },
          ]}
        />

        <TimeSeriesChart
          title="API Latency Distribution (Avg & P95)"
          subtitle="Response time trend in milliseconds across all relay endpoints"
          buckets={http.series.map((p) => p.bucket)}
          unit=" ms"
          series={[
            {
              id: 'p95',
              label: 'P95 latency',
              color: 'var(--df-cat-2)',
              values: http.series.map((p) => p.p95LatencyMs),
              area: true,
            },
            {
              id: 'avg',
              label: 'Avg latency',
              color: 'var(--df-cat-3)',
              values: http.series.map((p) => p.avgLatencyMs),
              dashed: true,
            },
          ]}
        />
      </div>

      {/* ── User Growth & Activity Heatmap ── */}
      <div className="adm-grid-2">
        <StackedBarChart
          title="Daily Active Users & New Signups"
          subtitle="Distinct active accounts alongside daily new registrations"
          buckets={userGrowth.map((p) => p.bucket)}
          series={[
            {
              id: 'active',
              label: 'Active users',
              color: 'var(--df-cat-1)',
              values: userGrowth.map((p) => p.activeAccounts),
            },
            {
              id: 'new',
              label: 'New signups',
              color: 'var(--df-cat-3)',
              values: userGrowth.map((p) => p.newAccounts),
            },
          ]}
        />

        <ActivityHeatmap
          title="7×24 System Traffic Heatmap"
          subtitle="UTC hourly request intensity by day of week"
          cells={http.heatmap}
        />
      </div>

      {/* ── Breakdowns Row ── */}
      <div className="adm-grid-3">
        <RankedBarList
          title="HTTP Status Distribution"
          subtitle="Response classes in selected window"
          items={statusItems}
        />

        <RankedBarList
          title="Client Feature Telemetry"
          subtitle={`${usage.totalEvents.toLocaleString()} beacons across ${usage.uniqueSessions} sessions`}
          items={usage.byEventType.slice(0, 7).map((e) => ({
            id: e.eventType,
            label: e.eventType,
            value: e.count,
          }))}
          emptyMessage="No client usage beacons received in this window yet."
        />

        <RankedBarList
          title="Security & Platform Adoption"
          subtitle={`Devices: ${counts.approvedDevices} approved · ${counts.pendingDevices} pending · DB ${formatBytes(counts.pgDbSizeBytes)}`}
          items={[
            {
              id: 'onboarded',
              label: 'Onboarding Completed',
              value: onboardPct,
              valueText: `${onboardPct}%`,
              meta: `${counts.accountsOnboarded}/${counts.totalAccounts}`,
              color: 'var(--df-cat-1)',
            },
            {
              id: 'passkeys',
              label: 'Passkey Adoption',
              value: passkeyPct,
              valueText: `${passkeyPct}%`,
              meta: `${counts.accountsWithPasskeys} users`,
              color: 'var(--df-cat-3)',
            },
            {
              id: 'totp',
              label: 'TOTP 2FA Adoption',
              value: totpPct,
              valueText: `${totpPct}%`,
              meta: `${counts.accountsWithTotp} users`,
              color: 'var(--df-cat-7)',
            },
            ...oauthItems.map((o) => ({
              ...o,
              label: `OAuth · ${o.label}`,
              color: 'var(--df-cat-4)',
            })),
            ...platformItems.map((p) => ({
              ...p,
              label: `Devices · ${p.label}`,
              color: 'var(--df-cat-5)',
            })),
          ]}
        />
      </div>

      {/* ── Business & School Suite Provider Health ── */}
      {suiteProviders && suiteProviders.length > 0 && (
        <section className="adm-panel" aria-label="Business and School Suite Providers">
          <div className="adm-panel__head">
            <div>
              <h3 className="adm-panel__title">Business &amp; School Suite Providers</h3>
              <p className="adm-panel__sub">
                Connector configuration posture, encrypted vault connections, and proxy traffic
                (aggregate only — zero user content stored)
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="df-badge df-badge--neutral adm-mono">
                {suiteProviders.filter((p) => p.configured).length}/{suiteProviders.length} active
              </span>
              <button
                type="button"
                className="df-btn df-btn--outline df-btn--sm"
                onClick={() => onNavigate('integrations')}
              >
                Configure OAuth
              </button>
            </div>
          </div>
          <div className="adm-kpi-grid adm-kpi-grid--3">
            {suiteProviders.map((prov) => {
              const tone = !prov.configured
                ? 'neutral'
                : prov.errorRatePct >= 10
                  ? 'critical'
                  : prov.errorRatePct > 0
                    ? 'warning'
                    : 'good';
              return (
                <div key={prov.id} className="adm-kpi-card">
                  <div className="adm-kpi-card__top">
                    <span className="adm-kpi-card__label">{prov.name}</span>
                    <span className={`adm-status-pill adm-status-pill--${tone}`}>
                      {prov.configured ? 'Configured' : 'Unconfigured'}
                    </span>
                  </div>
                  <div className="adm-kpi-card__value">
                    {prov.id === 'ics_proxy'
                      ? `${prov.requests.toLocaleString()} fetches`
                      : `${prov.connectedAccounts} connected`}
                  </div>
                  <div className="adm-kpi-card__sub">
                    {prov.category} · {prov.mode}
                    {prov.requests > 0 ? ` · ${prov.requests} req (${prov.errorRatePct}% err)` : ''}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Top Endpoints & Top Active Users ── */}
      <div className="adm-grid-asymmetric">
        <section className="adm-panel" aria-label="Top API Endpoints">
          <div className="adm-panel__head">
            <div>
              <h3 className="adm-panel__title">Top Endpoints &amp; Latency</h3>
              <p className="adm-panel__sub">
                Highest-volume routes with P95 latency and error rate
              </p>
            </div>
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              onClick={() => onNavigate('logs')}
            >
              Inspect logs
            </button>
          </div>
          {http.topEndpoints.length === 0 ? (
            <p className="adm-empty">No endpoint traffic recorded in this window yet.</p>
          ) : (
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Route</th>
                    <th className="adm-num">Requests</th>
                    <th className="adm-num">Avg</th>
                    <th className="adm-num">P95</th>
                    <th className="adm-num">Err %</th>
                  </tr>
                </thead>
                <tbody>
                  {http.topEndpoints.slice(0, 10).map((ep) => (
                    <tr key={`${ep.method}:${ep.route}`}>
                      <td>
                        <span
                          className="df-badge df-badge--neutral adm-mono"
                          style={{ marginRight: 6 }}
                        >
                          {ep.method}
                        </span>
                        <span className="adm-mono">{ep.route}</span>
                      </td>
                      <td className="adm-num">{ep.count.toLocaleString()}</td>
                      <td className="adm-num">{formatDuration(ep.avgLatencyMs)}</td>
                      <td className="adm-num">{formatDuration(ep.p95LatencyMs)}</td>
                      <td className="adm-num">
                        <span
                          className={`adm-status-pill adm-status-pill--${
                            ep.errorRatePct >= 10
                              ? 'critical'
                              : ep.errorRatePct > 0
                                ? 'warning'
                                : 'good'
                          }`}
                        >
                          {ep.errorRatePct}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="adm-panel" aria-label="Most Active Users">
          <div className="adm-panel__head">
            <div>
              <h3 className="adm-panel__title">Most Active Users</h3>
              <p className="adm-panel__sub">Click any user for full 360° telemetry &amp; actions</p>
            </div>
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              onClick={() => onNavigate('users')}
            >
              All users ({counts.totalAccounts})
            </button>
          </div>
          {topUsers.length === 0 ? (
            <p className="adm-empty">No user accounts registered yet.</p>
          ) : (
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th className="adm-num">Req (30d)</th>
                    <th className="adm-num">Events</th>
                    <th>Last active</th>
                  </tr>
                </thead>
                <tbody>
                  {topUsers.map((u) => (
                    <tr key={u.id} className="adm-row-click" onClick={() => onSelectUser(u.id)}>
                      <td>
                        <strong>{u.displayName || 'Member'}</strong>
                        <div className="adm-panel__sub">{u.email}</div>
                      </td>
                      <td className="adm-num">{u.requests30d.toLocaleString()}</td>
                      <td className="adm-num">{u.events30d.toLocaleString()}</td>
                      <td>{formatRelativeTime(u.lastActiveAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
