import { type JSX, useCallback, useEffect, useRef, useState } from 'react';
import {
  type AdminAuditItem,
  type AiLogItem,
  type AuditLogItem,
  adminApi,
  type HttpLogItem,
  type LiveLogEvent,
  type TimeRange,
  type UsageEventItem,
} from '../api';
import { formatDuration } from '../charts/AdminCharts';

export interface LogsPanelProps {
  readonly range: TimeRange;
  readonly onSelectUser: (accountId: string) => void;
  readonly onToast: (msg: string) => void;
}

type LogTab = 'live' | 'http' | 'audit' | 'usage' | 'ai' | 'admin';

export function LogsPanel({ range, onSelectUser, onToast }: LogsPanelProps): JSX.Element {
  const [tab, setTab] = useState<LogTab>('live');

  // Live SSE tail state
  const [liveEvents, setLiveEvents] = useState<LiveLogEvent[]>([]);
  const [livePaused, setLivePaused] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const [liveFilter, setLiveFilter] = useState('');
  const [liveKind, setLiveKind] = useState<string>('all');
  const pausedRef = useRef(false);
  pausedRef.current = livePaused;

  // Historical filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [serviceFilter, setServiceFilter] = useState('all');
  const [loading, setLoading] = useState(false);

  const [httpRows, setHttpRows] = useState<readonly HttpLogItem[]>([]);
  const [auditRows, setAuditRows] = useState<readonly AuditLogItem[]>([]);
  const [usageRows, setUsageRows] = useState<readonly UsageEventItem[]>([]);
  const [aiRows, setAiRows] = useState<readonly AiLogItem[]>([]);
  const [adminRows, setAdminRows] = useState<readonly AdminAuditItem[]>([]);
  const [total, setTotal] = useState(0);

  // Connect live tail when on 'live' tab
  useEffect(() => {
    if (tab !== 'live') return;
    const es = new EventSource('/v1/admin/logs/stream', { withCredentials: true });
    es.onopen = () => setLiveConnected(true);
    es.onerror = () => setLiveConnected(false);
    es.addEventListener('backlog', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as { events?: LiveLogEvent[] };
        if (Array.isArray(parsed.events)) {
          setLiveEvents(parsed.events);
        }
      } catch {}
    });
    es.addEventListener('log', (ev) => {
      if (pausedRef.current) return;
      try {
        const item = JSON.parse((ev as MessageEvent).data) as LiveLogEvent;
        setLiveEvents((prev) => [item, ...prev].slice(0, 250));
      } catch {}
    });
    return () => {
      es.close();
      setLiveConnected(false);
    };
  }, [tab]);

  const loadTab = useCallback(async () => {
    if (tab === 'live') return;
    setLoading(true);
    try {
      if (tab === 'http') {
        const r = await adminApi.logsHttp({
          q: search.trim(),
          status: statusFilter,
          service: serviceFilter,
          range,
          limit: 120,
        });
        setHttpRows(r.items);
        setTotal(r.total);
      } else if (tab === 'audit') {
        const r = await adminApi.logsAudit({ eventType: search.trim(), limit: 120 });
        setAuditRows(r.items);
        setTotal(r.total);
      } else if (tab === 'usage') {
        const r = await adminApi.logsUsage({ eventType: search.trim(), range, limit: 120 });
        setUsageRows(r.items);
        setTotal(r.total);
      } else if (tab === 'ai') {
        const r = await adminApi.logsAi({ range, limit: 120 });
        setAiRows(r.items);
        setTotal(r.total);
      } else if (tab === 'admin') {
        const r = await adminApi.logsAdminAudit({ action: search.trim(), limit: 120 });
        setAdminRows(r.items);
        setTotal(r.total);
      }
    } catch {
      onToast('Could not load logs.');
    } finally {
      setLoading(false);
    }
  }, [tab, search, statusFilter, serviceFilter, range, onToast]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  const filteredLive = liveEvents.filter((ev) => {
    if (liveKind !== 'all' && ev.kind !== liveKind) return false;
    if (liveFilter.trim()) {
      const needle = liveFilter.trim().toLowerCase();
      const hay =
        `${ev.summary} ${ev.route ?? ''} ${ev.accountId ?? ''} ${JSON.stringify(ev.metadata ?? {})}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  const exportType = tab === 'live' ? 'http' : tab;

  return (
    <section className="adm-panel" aria-label="Log explorer">
      <div className="adm-panel__head">
        <div>
          <h2 className="adm-panel__title">Live Logs &amp; Telemetry Explorer</h2>
          <p className="adm-panel__sub">
            Real-time SSE tail plus searchable HTTP, Security Audit, Client Usage, AI, and Admin
            Audit logs
          </p>
        </div>

        <div className="adm-toolbar__group">
          <a
            className="df-btn df-btn--outline df-btn--sm"
            href={`/v1/admin/logs/export?type=${exportType}&format=csv&range=${range}`}
          >
            Export CSV
          </a>
          <a
            className="df-btn df-btn--outline df-btn--sm"
            href={`/v1/admin/logs/export?type=${exportType}&format=json&range=${range}`}
          >
            Export JSON
          </a>
        </div>
      </div>

      <div className="adm-toolbar">
        <fieldset className="adm-seg" aria-label="Log stream category">
          {(
            [
              ['live', 'Live Tail'],
              ['http', 'HTTP & Errors'],
              ['audit', 'Security Audit'],
              ['usage', 'Client Usage'],
              ['ai', 'Glance AI'],
              ['admin', 'Admin Audit'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </fieldset>

        {tab === 'live' ? (
          <div className="adm-toolbar__group">
            <span
              className={`adm-status-pill adm-status-pill--${liveConnected ? 'good' : 'warning'}`}
            >
              <span className="adm-status-dot" aria-hidden="true" />
              {liveConnected ? 'Streaming' : 'Reconnecting'}
            </span>
            <input
              type="search"
              className="adm-input"
              style={{ width: 200, minHeight: 34 }}
              placeholder="Filter live stream…"
              aria-label="Filter live stream"
              value={liveFilter}
              onChange={(e) => setLiveFilter(e.target.value)}
            />
            <select
              className="adm-select"
              style={{ width: 120, minHeight: 34 }}
              aria-label="Event kind"
              value={liveKind}
              onChange={(e) => setLiveKind(e.target.value)}
            >
              <option value="all">All kinds</option>
              <option value="http">HTTP</option>
              <option value="error">Errors</option>
              <option value="usage">Client</option>
              <option value="ai">AI</option>
              <option value="admin">Admin</option>
            </select>
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              onClick={() => setLivePaused((p) => !p)}
            >
              {livePaused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              onClick={() => setLiveEvents([])}
            >
              Clear
            </button>
          </div>
        ) : (
          <div className="adm-toolbar__group">
            <input
              type="search"
              className="adm-input"
              style={{ width: 220, minHeight: 34 }}
              placeholder="Search route, event, account…"
              aria-label="Search logs"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {tab === 'http' && (
              <>
                <select
                  className="adm-select"
                  style={{ width: 115, minHeight: 34 }}
                  aria-label="Status class"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="all">All status</option>
                  <option value="2xx">2xx OK</option>
                  <option value="3xx">3xx</option>
                  <option value="4xx">4xx</option>
                  <option value="5xx">5xx</option>
                  <option value="errors">All Errors</option>
                </select>
                <select
                  className="adm-select"
                  style={{ width: 110, minHeight: 34 }}
                  aria-label="Service"
                  value={serviceFilter}
                  onChange={(e) => setServiceFilter(e.target.value)}
                >
                  <option value="all">All svcs</option>
                  <option value="relay">Relay</option>
                  <option value="web">Web</option>
                </select>
              </>
            )}
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              onClick={() => void loadTab()}
            >
              Refresh ({total})
            </button>
          </div>
        )}
      </div>

      {tab === 'live' && (
        <div className="adm-log-stream" role="log" aria-live="polite">
          {filteredLive.length === 0 ? (
            <p className="adm-empty">Waiting for live events…</p>
          ) : (
            filteredLive.map((ev) => (
              <div key={ev.id} className={`adm-log-line adm-log-line--${ev.level}`}>
                <span>{new Date(ev.timestamp).toLocaleTimeString()}</span>
                <span className="df-badge df-badge--neutral">{ev.kind.toUpperCase()}</span>
                <span>{ev.summary}</span>
                <span>
                  {ev.accountId ? (
                    <button
                      type="button"
                      className="df-btn df-btn--ghost df-btn--sm adm-mono"
                      onClick={() => onSelectUser(ev.accountId!)}
                    >
                      {ev.accountId.slice(0, 10)}…
                    </button>
                  ) : null}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'http' && (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Svc</th>
                <th>Route</th>
                <th>Status</th>
                <th className="adm-num">Latency</th>
                <th>Account</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {loading && httpRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="adm-empty">
                    Loading HTTP logs…
                  </td>
                </tr>
              ) : httpRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="adm-empty">
                    No matching HTTP requests.
                  </td>
                </tr>
              ) : (
                httpRows.map((r) => (
                  <tr key={r.id}>
                    <td className="adm-mono">{new Date(r.createdAt).toLocaleString()}</td>
                    <td>
                      <span className="df-badge df-badge--neutral">{r.service}</span>
                    </td>
                    <td className="adm-mono">
                      <strong>{r.method}</strong> {r.route}
                    </td>
                    <td>
                      <span
                        className={`df-badge ${
                          r.statusCode >= 500
                            ? 'df-badge--error'
                            : r.statusCode >= 400
                              ? 'df-badge--warning'
                              : 'df-badge--success'
                        }`}
                      >
                        {r.statusCode}
                      </span>
                    </td>
                    <td className="adm-num">{formatDuration(r.durationMs)}</td>
                    <td>
                      {r.accountId ? (
                        <button
                          type="button"
                          className="df-btn df-btn--ghost df-btn--sm adm-mono"
                          onClick={() => onSelectUser(r.accountId!)}
                        >
                          {r.accountId.slice(0, 10)}…
                        </button>
                      ) : (
                        <span className="adm-panel__sub">anon</span>
                      )}
                    </td>
                    <td className="adm-mono">{r.errorCode ?? '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'audit' && (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Account</th>
                <th>Event</th>
                <th>Device</th>
                <th>Metadata</th>
              </tr>
            </thead>
            <tbody>
              {auditRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="adm-empty">
                    No security audit events found.
                  </td>
                </tr>
              ) : (
                auditRows.map((e) => (
                  <tr key={e.id}>
                    <td className="adm-mono">{new Date(e.createdAt).toLocaleString()}</td>
                    <td>
                      <button
                        type="button"
                        className="df-btn df-btn--ghost df-btn--sm"
                        onClick={() => onSelectUser(e.accountId)}
                      >
                        {e.accountEmail ?? e.accountId.slice(0, 12)}
                      </button>
                    </td>
                    <td>
                      <span className="df-badge df-badge--brand adm-mono">{e.eventType}</span>
                    </td>
                    <td className="adm-mono">{e.deviceId?.slice(0, 10) ?? '—'}</td>
                    <td className="adm-mono">{JSON.stringify(e.metadata)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'usage' && (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Event</th>
                <th>Surface</th>
                <th>User / Session</th>
                <th>Metadata</th>
              </tr>
            </thead>
            <tbody>
              {usageRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="adm-empty">
                    No client usage beacons recorded yet.
                  </td>
                </tr>
              ) : (
                usageRows.map((u) => (
                  <tr key={u.id}>
                    <td className="adm-mono">{new Date(u.createdAt).toLocaleString()}</td>
                    <td>
                      <span
                        className={`df-badge ${u.eventType === 'client.error' ? 'df-badge--error' : 'df-badge--info'} adm-mono`}
                      >
                        {u.eventType}
                      </span>
                    </td>
                    <td>{u.surface}</td>
                    <td>
                      {u.accountId ? (
                        <button
                          type="button"
                          className="df-btn df-btn--ghost df-btn--sm adm-mono"
                          onClick={() => onSelectUser(u.accountId!)}
                        >
                          {u.accountId.slice(0, 10)}…
                        </button>
                      ) : (
                        <span className="adm-mono">{u.sessionKey.slice(0, 12)}</span>
                      )}
                    </td>
                    <td className="adm-mono">{JSON.stringify(u.metadata)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'ai' && (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Kind</th>
                <th>Provider / Model</th>
                <th>Status</th>
                <th className="adm-num">Est Tokens</th>
                <th className="adm-num">Latency</th>
                <th>User</th>
              </tr>
            </thead>
            <tbody>
              {aiRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="adm-empty">
                    No Glance AI or TTS calls recorded in this window.
                  </td>
                </tr>
              ) : (
                aiRows.map((a) => (
                  <tr key={a.id}>
                    <td className="adm-mono">{new Date(a.createdAt).toLocaleString()}</td>
                    <td>{a.kind}</td>
                    <td className="adm-mono">
                      {a.provider}/{a.model ?? 'default'}
                    </td>
                    <td>
                      <span
                        className={`df-badge ${a.status === 'ok' ? 'df-badge--success' : 'df-badge--error'}`}
                      >
                        {a.status}
                      </span>
                    </td>
                    <td className="adm-num">{a.estTokens.toLocaleString()}</td>
                    <td className="adm-num">{formatDuration(a.durationMs)}</td>
                    <td>
                      {a.accountId ? (
                        <button
                          type="button"
                          className="df-btn df-btn--ghost df-btn--sm adm-mono"
                          onClick={() => onSelectUser(a.accountId!)}
                        >
                          {a.accountId.slice(0, 10)}…
                        </button>
                      ) : (
                        'local'
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'admin' && (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Admin</th>
                <th>Action</th>
                <th>Target</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {adminRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="adm-empty">
                    No admin audit records yet.
                  </td>
                </tr>
              ) : (
                adminRows.map((a) => (
                  <tr key={a.id}>
                    <td className="adm-mono">{new Date(a.createdAt).toLocaleString()}</td>
                    <td>
                      <strong>{a.adminUsername}</strong>
                    </td>
                    <td>
                      <span className="df-badge df-badge--brand adm-mono">{a.action}</span>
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
      )}
    </section>
  );
}
