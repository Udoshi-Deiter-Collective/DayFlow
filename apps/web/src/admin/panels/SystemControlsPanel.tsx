import { type FormEvent, type JSX, useCallback, useEffect, useState } from 'react';
import {
  AdminApiError,
  type AdminAuditItem,
  type AdminIdentity,
  type AdminSessionItem,
  adminApi,
  type RuntimeSystemSettings,
  type SystemHealthResponse,
  type TimeRange,
} from '../api';
import {
  CapacityGauge,
  formatBytes,
  formatDuration,
  formatRelativeTime,
  formatUptime,
  KpiSparkCard,
  TimeSeriesChart,
} from '../charts/AdminCharts';

// ── 1. System Infrastructure & Performance Panel ───────────────────────────

export function InfrastructurePanel({
  range,
  onToast,
}: {
  readonly range: TimeRange;
  readonly onToast: (msg: string) => void;
}): JSX.Element {
  const [data, setData] = useState<SystemHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await adminApi.systemHealth(range));
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : 'Failed to load infrastructure health.');
    } finally {
      setLoading(false);
    }
  }, [range, onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAction(name: string, fn: () => Promise<void>): Promise<void> {
    setBusy(name);
    try {
      await fn();
      await load();
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : `${name} failed.`);
    } finally {
      setBusy(null);
    }
  }

  if (loading && !data) {
    return (
      <section className="adm-panel">
        <p className="adm-empty">Collecting live host, PostgreSQL, and Redis telemetry…</p>
      </section>
    );
  }
  if (!data) {
    return (
      <section className="adm-panel">
        <p className="adm-empty">Infrastructure telemetry unavailable.</p>
      </section>
    );
  }

  const { live, snapshots, tableStats, config } = data;
  const cpuPct = Math.min(100, (live.cpuLoad1m / Math.max(1, live.cpuCores)) * 100);
  const heapPct = live.memHeapTotalMb > 0 ? (live.memHeapUsedMb / live.memHeapTotalMb) * 100 : 0;
  const lagPct = Math.min(100, (live.eventLoopLagMs / 100) * 100);

  return (
    <>
      <div className="adm-kpi-grid">
        <KpiSparkCard
          label="PostgreSQL"
          value={live.pgStatus.toUpperCase()}
          status={live.pgStatus === 'ok' ? 'good' : 'critical'}
          statusLabel={`${live.pgActiveConns} conns`}
          subtext={`Database size: ${formatBytes(live.pgDbSizeBytes)}`}
          colorVar="var(--df-cat-1)"
        />
        <KpiSparkCard
          label="Redis Store"
          value={live.redisStatus.toUpperCase()}
          status={live.redisStatus === 'ok' ? 'good' : 'critical'}
          statusLabel={`${live.redisKeys} keys`}
          subtext={`Mem ${formatBytes(live.redisMemBytes)} · Hit ratio ${live.redisHitRatioPct}% · ${live.redisOpsPerSec} ops/s`}
          colorVar="var(--df-cat-3)"
        />
        <KpiSparkCard
          label="Node.js Relay Process"
          value={`${live.memRssMb.toFixed(0)} MB RSS`}
          status={live.eventLoopLagMs > 50 ? 'warning' : 'good'}
          statusLabel={`Loop ${live.eventLoopLagMs} ms`}
          subtext={`${live.nodeVersion} · Uptime ${formatUptime(live.uptimeSeconds)}`}
          colorVar="var(--df-cat-4)"
        />
        <KpiSparkCard
          label="Host System"
          value={`${live.cpuLoad1m.toFixed(2)} load`}
          status={cpuPct > 85 ? 'warning' : 'good'}
          statusLabel={`${live.cpuCores} cores`}
          subtext={`${live.platform} · RAM ${live.hostMemUsedPct}% (${Math.round(live.hostMemUsedMb)} / ${Math.round(live.hostMemTotalMb)} MB)`}
          colorVar="var(--df-cat-7)"
        />
      </div>

      {/* Live Capacity Gauges + Quick Maintenance Actions */}
      <div className="adm-grid-asymmetric">
        <section className="adm-panel" aria-label="Live resource capacity">
          <div className="adm-panel__head">
            <div>
              <h3 className="adm-panel__title">Live Resource Utilization</h3>
              <p className="adm-panel__sub">
                Host {live.hostname} · Captured {formatRelativeTime(live.capturedAt)}
              </p>
            </div>
          </div>
          <div className="adm-gauge-grid">
            <CapacityGauge
              label="CPU Load (1m / Cores)"
              valueText={`${live.cpuLoad1m.toFixed(2)} / ${live.cpuCores}`}
              percent={cpuPct}
              subtext={`5m: ${live.cpuLoad5m.toFixed(2)} · 15m: ${live.cpuLoad15m.toFixed(2)}`}
            />
            <CapacityGauge
              label="Host RAM Utilization"
              valueText={`${live.hostMemUsedPct}%`}
              percent={live.hostMemUsedPct}
              subtext={`${Math.round(live.hostMemUsedMb)} MB of ${Math.round(live.hostMemTotalMb)} MB`}
            />
            <CapacityGauge
              label="V8 Heap Used"
              valueText={`${live.memHeapUsedMb.toFixed(1)} / ${live.memHeapTotalMb.toFixed(1)} MB`}
              percent={heapPct}
              subtext={`RSS total: ${live.memRssMb.toFixed(1)} MB`}
            />
            <CapacityGauge
              label="Event Loop Lag"
              valueText={`${live.eventLoopLagMs.toFixed(2)} ms`}
              percent={lagPct}
              warnAt={40}
              critAt={80}
              subtext="Target < 20 ms for responsive SSE & auth"
            />
          </div>
        </section>

        <section className="adm-panel" aria-label="System maintenance actions">
          <div className="adm-panel__head">
            <div>
              <h3 className="adm-panel__title">Operations &amp; Maintenance</h3>
              <p className="adm-panel__sub">
                On-demand snapshots, cache flushes &amp; retention pruning
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              className="df-btn df-btn--primary df-btn--sm"
              disabled={busy !== null}
              onClick={() =>
                void runAction('snapshot', async () => {
                  await adminApi.captureSnapshot();
                  onToast('Captured infrastructure metrics snapshot.');
                })
              }
            >
              Capture metrics snapshot now
            </button>
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              disabled={busy !== null}
              onClick={() =>
                void runAction('flush-redis', async () => {
                  const r = await adminApi.flushRedis();
                  onToast(`Flushed ${r.deletedKeys} DayFlow Redis challenge/rate-limit key(s).`);
                })
              }
            >
              Flush Redis relay cache
            </button>
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              disabled={busy !== null}
              onClick={() =>
                void runAction('flush-rss', async () => {
                  const r = await adminApi.flushRss();
                  onToast(
                    r.webReachable
                      ? `Flushed ${r.cleared} cached RSS feed(s).`
                      : 'dayflow-web was unreachable for RSS flush.',
                  );
                })
              }
            >
              Flush RSS feed cache
            </button>
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              disabled={busy !== null}
              onClick={() =>
                void runAction('prune', async () => {
                  const r = await adminApi.pruneLogs();
                  const totalDel =
                    r.httpLogsDeleted +
                    r.usageEventsDeleted +
                    r.aiLogsDeleted +
                    r.snapshotsDeleted +
                    r.feedLogsDeleted;
                  onToast(`Pruned ${totalDel} telemetry row(s) older than ${r.retentionDays}d.`);
                })
              }
            >
              Prune telemetry logs ({data.settings.telemetryControls.retentionDays}d retention)
            </button>
          </div>
        </section>
      </div>

      {/* Historical Snapshots Charts */}
      <div className="adm-grid-2">
        <TimeSeriesChart
          title="Process Memory & Heap History"
          subtitle="Recorded minute-level Node.js RSS & V8 heap usage (MB)"
          buckets={snapshots.map((s) => s.capturedAt)}
          unit=" MB"
          series={[
            {
              id: 'rss',
              label: 'RSS MB',
              color: 'var(--df-cat-1)',
              values: snapshots.map((s) => s.memRssMb),
              area: true,
            },
            {
              id: 'heap',
              label: 'Heap Used MB',
              color: 'var(--df-cat-3)',
              values: snapshots.map((s) => s.memHeapUsedMb),
            },
          ]}
          emptyMessage="Click 'Capture metrics snapshot now' or wait 60s for periodic samples."
        />
        <TimeSeriesChart
          title="Rolling Throughput & P95 Latency"
          subtitle="Historical requests/min and P95 latency captured by sampler"
          buckets={snapshots.map((s) => s.capturedAt)}
          series={[
            {
              id: 'rpm',
              label: 'Req/min',
              color: 'var(--df-cat-4)',
              values: snapshots.map((s) => s.reqPerMin),
              area: true,
            },
            {
              id: 'p95',
              label: 'P95 ms',
              color: 'var(--df-cat-2)',
              values: snapshots.map((s) => s.p95LatencyMs),
            },
          ]}
          emptyMessage="No snapshots captured in this window yet."
        />
      </div>

      {/* PostgreSQL Table Stats & Sanitized Config */}
      <div className="adm-grid-2">
        <section className="adm-panel" aria-label="Database table sizes">
          <div className="adm-panel__head">
            <div>
              <h3 className="adm-panel__title">PostgreSQL Table Footprint</h3>
              <p className="adm-panel__sub">Approximate live rows and disk usage per table</p>
            </div>
          </div>
          <div className="adm-table-wrap adm-table-wrap--compact" style={{ maxHeight: 340 }}>
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Table</th>
                  <th className="adm-num">Approx rows</th>
                  <th className="adm-num">Total size</th>
                </tr>
              </thead>
              <tbody>
                {tableStats.map((t) => (
                  <tr key={t.tableName}>
                    <td className="adm-mono">{t.tableName}</td>
                    <td className="adm-num">{t.approxRows.toLocaleString()}</td>
                    <td className="adm-num">{formatBytes(t.totalBytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="adm-panel" aria-label="Sanitized runtime configuration">
          <div className="adm-panel__head">
            <div>
              <h3 className="adm-panel__title">Sanitized Runtime Configuration</h3>
              <p className="adm-panel__sub">
                Active environment bindings (all keys &amp; secrets redacted)
              </p>
            </div>
          </div>
          <div className="adm-kv-grid">
            <div className="adm-kv">
              <span className="adm-kv__k">Relay Bind</span>
              <span className="adm-kv__v adm-mono">
                {config.bind}:{config.port} ({config.isLocalOnlyBind ? 'local' : 'network'})
              </span>
            </div>
            <div className="adm-kv">
              <span className="adm-kv__k">Public URL</span>
              <span className="adm-kv__v adm-mono">{config.publicUrl}</span>
            </div>
            <div className="adm-kv">
              <span className="adm-kv__k">Web Origin</span>
              <span className="adm-kv__v adm-mono">{config.webOrigin}</span>
            </div>
            <div className="adm-kv">
              <span className="adm-kv__k">Log Level (Active / Env)</span>
              <span className="adm-kv__v adm-mono">
                {config.activeLogLevel} / {config.envLogLevel}
              </span>
            </div>
            <div className="adm-kv">
              <span className="adm-kv__k">Trust Proxy Hops</span>
              <span className="adm-kv__v">{config.trustProxy}</span>
            </div>
            <div className="adm-kv">
              <span className="adm-kv__k">SMTP From</span>
              <span className="adm-kv__v adm-mono">{config.smtpFrom}</span>
            </div>
            <div className="adm-kv">
              <span className="adm-kv__k">OAuth Configured</span>
              <span className="adm-kv__v">
                {Object.entries(config.oauthConfigured)
                  .filter(([, ok]) => ok)
                  .map(([k]) => k)
                  .join(', ') || 'None'}
              </span>
            </div>
            <div className="adm-kv">
              <span className="adm-kv__k">AI / TTS Providers</span>
              <span className="adm-kv__v">
                AI: {config.ai.provider} ({config.ai.model ?? '—'}) · TTS: {config.tts.provider}
              </span>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}

// ── 2. Runtime Controls & Governance Panel ─────────────────────────────────

export function RuntimeControlsPanel({
  onToast,
}: {
  readonly onToast: (msg: string) => void;
}): JSX.Element {
  const [settings, setSettings] = useState<RuntimeSystemSettings | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const h = await adminApi.systemHealth('24h');
      setSettings(h.settings);
    } catch {
      onToast('Failed to load runtime settings.');
    }
  }, [onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(patch: Partial<RuntimeSystemSettings>, label: string): Promise<void> {
    setSaving(true);
    try {
      const res = await adminApi.updateSettings(patch);
      setSettings(res.settings);
      onToast(label);
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  }

  if (!settings) {
    return (
      <section className="adm-panel">
        <p className="adm-empty">Loading runtime controls…</p>
      </section>
    );
  }

  return (
    <div className="adm-grid-2">
      {/* Maintenance Mode */}
      <section className="adm-panel" aria-label="Maintenance mode">
        <div className="adm-panel__head">
          <div>
            <h3 className="adm-panel__title">Maintenance Mode</h3>
            <p className="adm-panel__sub">
              Pauses user API traffic with 503 while keeping /v1/health and /admin operational
            </p>
          </div>
        </div>
        <div className="adm-switch-row">
          <div>
            <strong>Enable Maintenance Mode</strong>
            <span>Returns 503 MAINTENANCE_MODE to all non-admin user requests</span>
          </div>
          <input
            type="checkbox"
            className="adm-check"
            checked={settings.maintenanceMode.enabled}
            onChange={(e) =>
              setSettings({
                ...settings,
                maintenanceMode: { ...settings.maintenanceMode, enabled: e.target.checked },
              })
            }
          />
        </div>
        <div className="adm-field" style={{ marginBottom: 0 }}>
          <label htmlFor="ctrl-maint-msg">Maintenance banner message</label>
          <textarea
            id="ctrl-maint-msg"
            className="adm-textarea"
            value={settings.maintenanceMode.message}
            onChange={(e) =>
              setSettings({
                ...settings,
                maintenanceMode: { ...settings.maintenanceMode, message: e.target.value },
              })
            }
          />
        </div>
        <button
          type="button"
          className="df-btn df-btn--primary df-btn--sm"
          disabled={saving}
          onClick={() =>
            void save(
              { maintenanceMode: settings.maintenanceMode },
              settings.maintenanceMode.enabled
                ? 'Maintenance mode ENABLED.'
                : 'Maintenance mode disabled.',
            )
          }
        >
          Save maintenance settings
        </button>
      </section>

      {/* Auth & Signup Controls */}
      <section className="adm-panel" aria-label="Authentication controls">
        <div className="adm-panel__head">
          <div>
            <h3 className="adm-panel__title">Authentication &amp; Registration</h3>
            <p className="adm-panel__sub">
              Runtime feature gates applied immediately across /v1/auth/*
            </p>
          </div>
        </div>
        {(
          [
            ['emailAuthEnabled', 'Email OTP & Magic Link Auth', 'Allow passwordless email sign-in'],
            ['registrationOpen', 'Open New Account Signups', 'Allow new accounts to register'],
            ['oauthGoogle', 'Google OAuth', 'Expose Google sign-in when configured'],
            ['oauthMicrosoft', 'Microsoft OAuth', 'Expose Microsoft sign-in when configured'],
            ['oauthGithub', 'GitHub OAuth', 'Expose GitHub sign-in when configured'],
            ['oauthApple', 'Apple OAuth', 'Expose Apple sign-in when configured'],
          ] as const
        ).map(([key, title, desc]) => (
          <div key={key} className="adm-switch-row">
            <div>
              <strong>{title}</strong>
              <span>{desc}</span>
            </div>
            <input
              type="checkbox"
              className="adm-check"
              checked={settings.authControls[key]}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  authControls: { ...settings.authControls, [key]: e.target.checked },
                })
              }
            />
          </div>
        ))}
        <button
          type="button"
          className="df-btn df-btn--primary df-btn--sm"
          disabled={saving}
          onClick={() =>
            void save({ authControls: settings.authControls }, 'Auth controls updated.')
          }
        >
          Save authentication controls
        </button>
      </section>

      {/* Telemetry & Logging */}
      <section className="adm-panel" aria-label="Telemetry controls">
        <div className="adm-panel__head">
          <div>
            <h3 className="adm-panel__title">Logging &amp; Telemetry Controls</h3>
            <p className="adm-panel__sub">
              Live Pino log level, client beacon ingestion &amp; retention policy
            </p>
          </div>
        </div>
        <div className="adm-field" style={{ marginBottom: 0 }}>
          <label htmlFor="ctrl-log-level">Live Relay Log Level</label>
          <select
            id="ctrl-log-level"
            className="adm-select"
            value={settings.telemetryControls.logLevel}
            onChange={(e) =>
              setSettings({
                ...settings,
                telemetryControls: {
                  ...settings.telemetryControls,
                  logLevel: e.target
                    .value as RuntimeSystemSettings['telemetryControls']['logLevel'],
                },
              })
            }
          >
            <option value="trace">trace</option>
            <option value="debug">debug</option>
            <option value="info">info</option>
            <option value="warn">warn</option>
            <option value="error">error</option>
            <option value="fatal">fatal</option>
          </select>
        </div>
        <div className="adm-field" style={{ marginBottom: 0 }}>
          <label htmlFor="ctrl-retention">Telemetry retention (days)</label>
          <input
            id="ctrl-retention"
            type="number"
            min={1}
            max={365}
            className="adm-input"
            value={settings.telemetryControls.retentionDays}
            onChange={(e) =>
              setSettings({
                ...settings,
                telemetryControls: {
                  ...settings.telemetryControls,
                  retentionDays: Number(e.target.value) || 30,
                },
              })
            }
          />
        </div>
        <div className="adm-switch-row">
          <div>
            <strong>Client Usage Beacons (/alpha)</strong>
            <span>Collect anonymized feature &amp; error beacons from web clients</span>
          </div>
          <input
            type="checkbox"
            className="adm-check"
            checked={settings.telemetryControls.clientTelemetryEnabled}
            onChange={(e) =>
              setSettings({
                ...settings,
                telemetryControls: {
                  ...settings.telemetryControls,
                  clientTelemetryEnabled: e.target.checked,
                },
              })
            }
          />
        </div>
        <button
          type="button"
          className="df-btn df-btn--primary df-btn--sm"
          disabled={saving}
          onClick={() =>
            void save(
              { telemetryControls: settings.telemetryControls },
              'Logging & telemetry settings saved.',
            )
          }
        >
          Save telemetry controls
        </button>
      </section>

      {/* Anomaly Alert Thresholds */}
      <section className="adm-panel" aria-label="Alert thresholds">
        <div className="adm-panel__head">
          <div>
            <h3 className="adm-panel__title">Anomaly &amp; Alert Thresholds</h3>
            <p className="adm-panel__sub">
              Controls warning banners and Executive Health Score deductions
            </p>
          </div>
        </div>
        <div className="adm-field" style={{ marginBottom: 0 }}>
          <label htmlFor="th-err">HTTP Error Rate Warning (%)</label>
          <input
            id="th-err"
            type="number"
            step="0.5"
            min={0.5}
            max={100}
            className="adm-input"
            value={settings.alertThresholds.errorRatePctWarn}
            onChange={(e) =>
              setSettings({
                ...settings,
                alertThresholds: {
                  ...settings.alertThresholds,
                  errorRatePctWarn: Number(e.target.value) || 5,
                },
              })
            }
          />
        </div>
        <div className="adm-field" style={{ marginBottom: 0 }}>
          <label htmlFor="th-lat">P95 Latency Warning (ms)</label>
          <input
            id="th-lat"
            type="number"
            min={10}
            max={60000}
            className="adm-input"
            value={settings.alertThresholds.p95LatencyMsWarn}
            onChange={(e) =>
              setSettings({
                ...settings,
                alertThresholds: {
                  ...settings.alertThresholds,
                  p95LatencyMsWarn: Number(e.target.value) || 750,
                },
              })
            }
          />
        </div>
        <div className="adm-field" style={{ marginBottom: 0 }}>
          <label htmlFor="th-fail">Failed Admin Logins / Hour Warning</label>
          <input
            id="th-fail"
            type="number"
            min={1}
            max={1000}
            className="adm-input"
            value={settings.alertThresholds.failedLoginsPerHourWarn}
            onChange={(e) =>
              setSettings({
                ...settings,
                alertThresholds: {
                  ...settings.alertThresholds,
                  failedLoginsPerHourWarn: Number(e.target.value) || 15,
                },
              })
            }
          />
        </div>
        <button
          type="button"
          className="df-btn df-btn--primary df-btn--sm"
          disabled={saving}
          onClick={() =>
            void save({ alertThresholds: settings.alertThresholds }, 'Alert thresholds updated.')
          }
        >
          Save alert thresholds
        </button>
      </section>
    </div>
  );
}

// ── 3. Consolidated Operator Tools Panel ───────────────────────────────────

export function OperatorToolsPanel(): JSX.Element {
  const [tool, setTool] = useState<'inspector' | 'sentinel' | 'gallery' | 'manifest'>('inspector');
  const [manifest, setManifest] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (tool === 'manifest' && !manifest) {
      void adminApi
        .privacyManifest()
        .then(setManifest)
        .catch(() => {});
    }
  }, [tool, manifest]);

  const urlMap = {
    inspector: '/sentinel?view=inspector',
    sentinel: '/sentinel?view=sentinel',
    gallery: '/sentinel?view=gallery',
    manifest: '/v1/privacy/manifest',
  } as const;

  return (
    <section className="adm-panel" aria-label="Consolidated operator tools">
      <div className="adm-panel__head">
        <div>
          <h2 className="adm-panel__title">Consolidated Operator &amp; Diagnostic Tools</h2>
          <p className="adm-panel__sub">
            Signals Inspector (OPFS SQLite + hash rebuild), Design System Sentinel, Forms Gallery
            &amp; DF-142 Privacy Manifest
          </p>
        </div>
        <div className="adm-toolbar__group">
          <fieldset className="adm-seg" aria-label="Operator tool switcher">
            {(
              [
                ['inspector', 'Signals Inspector'],
                ['sentinel', 'Design Sentinel'],
                ['gallery', 'Forms Gallery'],
                ['manifest', 'Privacy Manifest'],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={tool === id} onClick={() => setTool(id)}>
                {label}
              </button>
            ))}
          </fieldset>
          <a
            className="df-btn df-btn--outline df-btn--sm"
            href={urlMap[tool]}
            target="_blank"
            rel="noreferrer"
          >
            Open in tab ↗
          </a>
          <a
            className="df-btn df-btn--outline df-btn--sm"
            href="/alpha/index.html"
            target="_blank"
            rel="noreferrer"
          >
            Alpha Board ↗
          </a>
        </div>
      </div>

      {tool === 'manifest' ? (
        <pre className="adm-pre">
          {manifest ? JSON.stringify(manifest, null, 2) : 'Loading /v1/privacy/manifest…'}
        </pre>
      ) : (
        <div className="adm-iframe-wrap">
          <iframe title={`DayFlow ${tool}`} src={urlMap[tool]} />
        </div>
      )}
    </section>
  );
}

// ── 4. Superuser Account Security & Admin Audit Panel ──────────────────────

export function AdminSecurityPanel({
  admin,
  onToast,
  onSignedOut,
}: {
  readonly admin: AdminIdentity;
  readonly onToast: (msg: string) => void;
  readonly onSignedOut: () => void;
}): JSX.Element {
  const [sessions, setSessions] = useState<readonly AdminSessionItem[]>([]);
  const [audits, setAudits] = useState<readonly AdminAuditItem[]>([]);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  const load = useCallback(async () => {
    try {
      const [sRes, aRes] = await Promise.all([
        adminApi.listAdminSessions(),
        adminApi.logsAdminAudit({ limit: 80 }),
      ]);
      setSessions(sRes.sessions);
      setAudits(aRes.items);
    } catch {
      onToast('Failed to load superuser security records.');
    }
  }, [onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleChangePassword(ev: FormEvent): Promise<void> {
    ev.preventDefault();
    if (newPassword.length < 8) {
      onToast('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      onToast('New password and confirmation do not match.');
      return;
    }
    setSavingPw(true);
    try {
      await adminApi.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onToast('Superuser password updated (scrypt hash persisted).');
      await load();
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : 'Password change failed.');
    } finally {
      setSavingPw(false);
    }
  }

  async function handleRevokeSession(sessionId: string, isCurrent: boolean): Promise<void> {
    try {
      await adminApi.revokeAdminSession(sessionId);
      onToast('Admin session revoked.');
      if (isCurrent) {
        onSignedOut();
      } else {
        await load();
      }
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : 'Could not revoke session.');
    }
  }

  return (
    <>
      <div className="adm-grid-2">
        <section className="adm-panel" aria-label="Superuser password rotation">
          <div className="adm-panel__head">
            <div>
              <h3 className="adm-panel__title">Superuser Credentials ({admin.username})</h3>
              <p className="adm-panel__sub">
                {admin.usingCustomPassword
                  ? `Custom password rotated ${formatRelativeTime(admin.passwordUpdatedAt)}`
                  : 'Using default / env superuser credentials — rotate below for production hardening'}
              </p>
            </div>
          </div>

          <form onSubmit={(ev) => void handleChangePassword(ev)}>
            <div className="adm-field">
              <label htmlFor="pw-cur">Current password</label>
              <input
                id="pw-cur"
                type="password"
                className="adm-input"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div className="adm-field">
              <label htmlFor="pw-new">New password (min 8 characters)</label>
              <input
                id="pw-new"
                type="password"
                className="adm-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </div>
            <div className="adm-field">
              <label htmlFor="pw-conf">Confirm new password</label>
              <input
                id="pw-conf"
                type="password"
                className="adm-input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>
            <button
              type="submit"
              className="df-btn df-btn--primary df-btn--sm"
              disabled={savingPw || !currentPassword || !newPassword}
            >
              {savingPw ? 'Updating…' : 'Rotate superuser password'}
            </button>
          </form>
        </section>

        <section className="adm-panel" aria-label="Active superuser sessions">
          <div className="adm-panel__head">
            <div>
              <h3 className="adm-panel__title">Active Superuser Sessions ({sessions.length})</h3>
              <p className="adm-panel__sub">HttpOnly cookie sessions authorized for /v1/admin/*</p>
            </div>
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              onClick={() => void load()}
            >
              Refresh
            </button>
          </div>
          <div className="adm-table-wrap adm-table-wrap--compact">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Session</th>
                  <th>Last active</th>
                  <th>Expires</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <span className="adm-mono">{s.id.slice(0, 12)}</span>{' '}
                      {s.isCurrent && <span className="df-badge df-badge--brand">Current</span>}
                      <div className="adm-panel__sub">{s.userAgent.slice(0, 56) || 'Browser'}</div>
                    </td>
                    <td>{formatRelativeTime(s.lastSeenAt)}</td>
                    <td>{new Date(s.expiresAt).toLocaleTimeString()}</td>
                    <td>
                      <button
                        type="button"
                        className="df-btn df-btn--outline df-btn--sm"
                        onClick={() => void handleRevokeSession(s.id, s.isCurrent)}
                      >
                        Revoke
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="adm-panel" aria-label="Admin action audit trail">
        <div className="adm-panel__head">
          <div>
            <h3 className="adm-panel__title">Immutable Administrator Audit Trail</h3>
            <p className="adm-panel__sub">
              Every login, failed attempt, user mutation, setting change, cache flush, and export
            </p>
          </div>
          <a
            className="df-btn df-btn--outline df-btn--sm"
            href="/v1/admin/logs/export?type=admin&format=csv"
          >
            Export CSV
          </a>
        </div>
        <div className="adm-table-wrap adm-table-wrap--compact" style={{ maxHeight: 380 }}>
          <table className="adm-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Target</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {audits.length === 0 ? (
                <tr>
                  <td colSpan={5} className="adm-empty">
                    No admin audit events recorded yet.
                  </td>
                </tr>
              ) : (
                audits.map((a) => (
                  <tr key={a.id}>
                    <td className="adm-mono">{new Date(a.createdAt).toLocaleString()}</td>
                    <td>
                      <strong>{a.adminUsername}</strong>
                    </td>
                    <td>
                      <span
                        className={`df-badge ${a.action.includes('failed') ? 'df-badge--error' : 'df-badge--brand'} adm-mono`}
                      >
                        {a.action}
                      </span>
                    </td>
                    <td className="adm-mono">
                      {a.targetType ? `${a.targetType}:${a.targetId ?? '—'}` : '—'}
                    </td>
                    <td className="adm-mono">{JSON.stringify(a.details)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

export { formatDuration };
