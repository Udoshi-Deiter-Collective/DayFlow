import { type JSX, useCallback, useEffect, useState } from 'react';
import {
  AdminApiError,
  type AiOverviewResponse,
  adminApi,
  type FeedsOverviewResponse,
  type TimeRange,
} from '../api';
import {
  CapacityGauge,
  formatCompact,
  formatDuration,
  formatRelativeTime,
  KpiSparkCard,
  RankedBarList,
  TimeSeriesChart,
} from '../charts/AdminCharts';

export interface AiFeedsPanelProps {
  readonly range: TimeRange;
  readonly onSelectUser: (accountId: string) => void;
  readonly onToast: (msg: string) => void;
}

export function AiFeedsPanel({ range, onSelectUser, onToast }: AiFeedsPanelProps): JSX.Element {
  const [aiData, setAiData] = useState<AiOverviewResponse | null>(null);
  const [feedsData, setFeedsData] = useState<FeedsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [probing, setProbing] = useState(false);
  const [feedSearch, setFeedSearch] = useState('');

  const [govDraft, setGovDraft] = useState({
    enabled: true,
    ttsEnabled: true,
    globalDailyLimit: 5000,
    perUserDailyLimit: 120,
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ai, feeds] = await Promise.all([adminApi.aiOverview(range), adminApi.feedsOverview()]);
      setAiData(ai);
      setFeedsData(feeds);
      setGovDraft(ai.governance);
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : 'Failed to load AI & Feeds data.');
    } finally {
      setLoading(false);
    }
  }, [range, onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function saveGovernance(): Promise<void> {
    try {
      await adminApi.updateSettings({ aiGovernance: govDraft });
      onToast('Glance AI & TTS governance settings saved.');
      await loadAll();
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : 'Could not update governance.');
    }
  }

  async function handleProbeFeeds(): Promise<void> {
    setProbing(true);
    try {
      const res = await adminApi.probeFeeds();
      onToast(`Probed ${res.probed} publishers: ${res.okCount} OK, ${res.errorCount} failed.`);
      await loadAll();
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : 'Feed probe failed.');
    } finally {
      setProbing(false);
    }
  }

  async function handleFlushRss(): Promise<void> {
    try {
      const res = await adminApi.flushRss();
      onToast(`Cleared ${res.cleared} cached RSS feed(s).`);
      await loadAll();
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : 'RSS cache flush failed.');
    }
  }

  if (loading && !aiData) {
    return (
      <section className="adm-panel">
        <p className="adm-empty">Loading Glance AI metering and RSS publisher health…</p>
      </section>
    );
  }

  const analytics = aiData?.analytics;
  const quotaPct =
    govDraft.globalDailyLimit > 0
      ? ((analytics?.callsTodayGlobal ?? 0) / govDraft.globalDailyLimit) * 100
      : 0;

  const publishers = (feedsData?.webStatus.publishers ?? []).filter((p) => {
    if (!feedSearch.trim()) return true;
    const q = feedSearch.trim().toLowerCase();
    return (
      p.source.toLowerCase().includes(q) ||
      p.topic.toLowerCase().includes(q) ||
      p.urlHost.toLowerCase().includes(q)
    );
  });

  return (
    <>
      {/* ── Glance AI & TTS KPIs ── */}
      <div className="adm-kpi-grid">
        <KpiSparkCard
          label={`AI + TTS Calls (${range})`}
          value={formatCompact(analytics?.totalCalls ?? 0)}
          status={(analytics?.errorCalls ?? 0) > 0 ? 'warning' : 'good'}
          statusLabel={`Provider: ${aiData?.provider ?? 'none'}`}
          subtext={`Chat ${analytics?.chatCalls ?? 0} · Stream ${analytics?.streamCalls ?? 0} · TTS ${analytics?.ttsCalls ?? 0}`}
          sparkData={analytics?.series.map((s) => s.calls) ?? []}
          colorVar="var(--df-cat-7)"
        />
        <KpiSparkCard
          label="Estimated Tokens"
          value={formatCompact(analytics?.totalEstTokens ?? 0)}
          status="neutral"
          statusLabel={aiData?.model ?? 'Local engine'}
          subtext={`${analytics?.totalActionsTriggered ?? 0} DayFlow actions executed by Glance`}
          sparkData={analytics?.series.map((s) => s.estTokens) ?? []}
          colorVar="var(--df-cat-1)"
        />
        <KpiSparkCard
          label="AI Latency (Avg / P95)"
          value={formatDuration(analytics?.p95DurationMs ?? 0)}
          status={(analytics?.p95DurationMs ?? 0) > 5000 ? 'warning' : 'good'}
          statusLabel={`Avg ${formatDuration(analytics?.avgDurationMs ?? 0)}`}
          subtext={`Error rate: ${analytics?.errorRatePct ?? 0}% (${analytics?.errorCalls ?? 0} failures)`}
          colorVar="var(--df-cat-4)"
        />
        <KpiSparkCard
          label="RSS Publishers"
          value={String(feedsData?.webStatus.totalPublishers ?? 0)}
          status={feedsData?.webStatus.reachable ? 'good' : 'warning'}
          statusLabel={feedsData?.webStatus.reachable ? 'Web bridge OK' : 'Web offline'}
          subtext={`${feedsData?.webStatus.cacheSize ?? 0} feeds hot in memory cache`}
          colorVar="var(--df-cat-3)"
        />
      </div>

      {/* ── AI Charts & Governance ── */}
      <div className="adm-grid-asymmetric">
        <TimeSeriesChart
          title="Glance AI & TTS Call Volume"
          subtitle={`Calls and failures over ${range}`}
          buckets={analytics?.series.map((s) => s.bucket) ?? []}
          series={[
            {
              id: 'calls',
              label: 'Calls',
              color: 'var(--df-cat-7)',
              values: analytics?.series.map((s) => s.calls) ?? [],
              area: true,
            },
            {
              id: 'errors',
              label: 'Errors',
              color: 'var(--df-status-critical)',
              values: analytics?.series.map((s) => s.errors) ?? [],
            },
          ]}
        />

        <section className="adm-panel" aria-label="AI governance controls">
          <div className="adm-panel__head">
            <div>
              <h3 className="adm-panel__title">Glance AI &amp; TTS Quotas</h3>
              <p className="adm-panel__sub">
                TTS provider: {aiData?.ttsProvider ?? 'none'} ({aiData?.ttsVoice ?? 'Web Speech'})
              </p>
            </div>
          </div>

          <CapacityGauge
            label="Global Daily AI Quota"
            valueText={`${analytics?.callsTodayGlobal ?? 0} / ${govDraft.globalDailyLimit}`}
            percent={quotaPct}
            subtext="UTC daily counter enforced on /v1/assistant/*"
          />

          <div className="adm-switch-row">
            <div>
              <strong>Glance AI Assistant</strong>
              <span>Allow server-backed LLM chat &amp; streaming</span>
            </div>
            <input
              type="checkbox"
              className="adm-check"
              checked={govDraft.enabled}
              onChange={(e) => setGovDraft((d) => ({ ...d, enabled: e.target.checked }))}
            />
          </div>

          <div className="adm-switch-row">
            <div>
              <strong>Neural TTS Voice</strong>
              <span>Allow server neural speech synthesis</span>
            </div>
            <input
              type="checkbox"
              className="adm-check"
              checked={govDraft.ttsEnabled}
              onChange={(e) => setGovDraft((d) => ({ ...d, ttsEnabled: e.target.checked }))}
            />
          </div>

          <div className="adm-grid-2">
            <div className="adm-field" style={{ marginBottom: 0 }}>
              <label htmlFor="ai-global-limit">Global daily cap (0 = unlimited)</label>
              <input
                id="ai-global-limit"
                type="number"
                min={0}
                className="adm-input"
                value={govDraft.globalDailyLimit}
                onChange={(e) =>
                  setGovDraft((d) => ({ ...d, globalDailyLimit: Number(e.target.value) || 0 }))
                }
              />
            </div>
            <div className="adm-field" style={{ marginBottom: 0 }}>
              <label htmlFor="ai-user-limit">Per-user daily cap</label>
              <input
                id="ai-user-limit"
                type="number"
                min={0}
                className="adm-input"
                value={govDraft.perUserDailyLimit}
                onChange={(e) =>
                  setGovDraft((d) => ({ ...d, perUserDailyLimit: Number(e.target.value) || 0 }))
                }
              />
            </div>
          </div>

          <button
            type="button"
            className="df-btn df-btn--primary df-btn--sm"
            onClick={() => void saveGovernance()}
          >
            Apply AI governance
          </button>
        </section>
      </div>

      {/* ── Top AI Users & Providers ── */}
      <div className="adm-grid-2">
        <RankedBarList
          title="Top Glance AI Users"
          subtitle="Click a user to inspect their 360° telemetry"
          items={(analytics?.topUsers ?? []).map((u) => ({
            id: u.accountId,
            label: u.accountId,
            value: u.calls,
            meta: `~${formatCompact(u.estTokens)} tok`,
            onClick: () => onSelectUser(u.accountId),
          }))}
          emptyMessage="No authenticated Glance AI calls in this period."
        />

        <RankedBarList
          title="AI Providers & Models"
          items={(analytics?.byProvider ?? []).map((p) => ({
            id: `${p.provider}:${p.model}`,
            label: `${p.provider} / ${p.model}`,
            value: p.calls,
            meta: `${formatDuration(p.avgDurationMs)} avg · ${p.errors} err`,
          }))}
          emptyMessage="No provider calls recorded in this window."
        />
      </div>

      {/* ── RSS Feed & Publisher Health ── */}
      <section className="adm-panel" aria-label="RSS publisher health">
        <div className="adm-panel__head">
          <div>
            <h3 className="adm-panel__title">
              RSS Feed &amp; Publisher Health ({feedsData?.webStatus.totalPublishers ?? 0})
            </h3>
            <p className="adm-panel__sub">
              Live status of all curated publishers powering /alpha/news
            </p>
          </div>
          <div className="adm-toolbar__group">
            <input
              type="search"
              className="adm-input"
              style={{ width: 200, minHeight: 34 }}
              placeholder="Filter publishers…"
              aria-label="Filter publishers"
              value={feedSearch}
              onChange={(e) => setFeedSearch(e.target.value)}
            />
            <button
              type="button"
              className="df-btn df-btn--primary df-btn--sm"
              disabled={probing}
              onClick={() => void handleProbeFeeds()}
            >
              {probing ? 'Probing feeds…' : 'Probe all feeds'}
            </button>
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              onClick={() => void handleFlushRss()}
            >
              Flush RSS cache
            </button>
          </div>
        </div>

        {publishers.length === 0 ? (
          <p className="adm-empty">
            {feedsData?.webStatus.reachable
              ? 'No publishers match your filter.'
              : 'dayflow-web internal bridge is unreachable. Ensure dayflow-web is running on its configured port.'}
          </p>
        ) : (
          <div className="adm-table-wrap adm-table-wrap--compact" style={{ maxHeight: 420 }}>
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Topic</th>
                  <th>Host</th>
                  <th>Status</th>
                  <th className="adm-num">Latency</th>
                  <th className="adm-num">Entries</th>
                  <th>Checked</th>
                </tr>
              </thead>
              <tbody>
                {publishers.map((p) => (
                  <tr key={`${p.topic}:${p.source}`}>
                    <td>
                      <strong>{p.source}</strong>
                      {p.lastError && (
                        <div className="adm-panel__sub" style={{ color: 'var(--df-ui-error)' }}>
                          {p.lastError}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="df-badge df-badge--neutral">{p.topic}</span>
                    </td>
                    <td className="adm-mono">{p.urlHost}</td>
                    <td>
                      <span
                        className={`df-badge ${
                          p.lastStatus === 'ok' || p.lastStatus === 'cached'
                            ? 'df-badge--success'
                            : p.lastStatus === 'error'
                              ? 'df-badge--error'
                              : 'df-badge--neutral'
                        }`}
                      >
                        {p.lastStatus}
                        {p.cached ? ' · hot' : ''}
                      </span>
                    </td>
                    <td className="adm-num">
                      {p.lastDurationMs > 0 ? formatDuration(p.lastDurationMs) : '—'}
                    </td>
                    <td className="adm-num">{p.lastEntryCount}</td>
                    <td>{formatRelativeTime(p.lastCheckedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
