import { type JSX, useCallback, useEffect, useState } from 'react';
import {
  type AdminAccountSummary,
  AdminApiError,
  adminApi,
  type TimeRange,
  type UserDetailResponse,
} from '../api';
import {
  formatBytes,
  formatCompact,
  formatDuration,
  formatRelativeTime,
  KpiSparkCard,
  RankedBarList,
  TimeSeriesChart,
} from '../charts/AdminCharts';

export interface UsersPanelProps {
  readonly range: TimeRange;
  readonly selectedUserId: string | null;
  readonly onSelectUser: (id: string | null) => void;
  readonly onToast: (msg: string) => void;
}

export function UsersPanel({
  range,
  selectedUserId,
  onSelectUser,
  onToast,
}: UsersPanelProps): JSX.Element {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'suspended' | 'deleting' | 'unverified'>(
    'all',
  );
  const [users, setUsers] = useState<readonly AdminAccountSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingList, setLoadingList] = useState(true);

  const [detail, setDetail] = useState<UserDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailLogTab, setDetailLogTab] = useState<'audit' | 'http' | 'usage' | 'ai'>('audit');

  const [editName, setEditName] = useState('');
  const [suspendReason, setSuspendReason] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await adminApi.listUsers({ search: search.trim(), status, limit: 100 });
      setUsers(res.items);
      setTotal(res.total);
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : 'Failed to load users.');
    } finally {
      setLoadingList(false);
    }
  }, [search, status, onToast]);

  const loadDetail = useCallback(
    async (id: string) => {
      setLoadingDetail(true);
      try {
        const res = await adminApi.getUserDetail(id, range);
        setDetail(res);
        setEditName(res.account.displayName);
        setSuspendReason(res.account.suspendedReason ?? '');
      } catch (err) {
        onToast(err instanceof AdminApiError ? err.message : 'Failed to load user details.');
      } finally {
        setLoadingDetail(false);
      }
    },
    [range, onToast],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedUserId) {
      void loadDetail(selectedUserId);
    } else {
      setDetail(null);
    }
  }, [selectedUserId, loadDetail]);

  async function runUserAction(label: string, fn: () => Promise<void>): Promise<void> {
    setBusyAction(label);
    try {
      await fn();
      if (selectedUserId) await loadDetail(selectedUserId);
      await loadList();
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : `Action failed: ${label}`);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExportJson(userId: string): Promise<void> {
    setBusyAction('export');
    try {
      const data = await adminApi.exportUserData(userId);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dayflow-user-${userId}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onToast('User account export downloaded.');
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : 'Export failed.');
    } finally {
      setBusyAction(null);
    }
  }

  // ── Per-User 360° Drill-Down View ──────────────────────────────────────────
  if (selectedUserId) {
    if (loadingDetail && !detail) {
      return (
        <section className="adm-panel">
          <p className="adm-empty">Loading 360° user profile and telemetry…</p>
        </section>
      );
    }
    if (!detail) {
      return (
        <section className="adm-panel">
          <div className="adm-toolbar">
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              onClick={() => onSelectUser(null)}
            >
              ← Back to users
            </button>
          </div>
          <p className="adm-empty">User account not found.</p>
        </section>
      );
    }

    const { account, preferences, devices, passkeys, identities, totp, telemetry } = detail;
    const isSuspended = account.suspendedAt !== null;
    const isDeleting = account.deletionScheduledFor !== null;

    return (
      <>
        <section className="adm-panel">
          <div className="adm-panel__head">
            <div className="adm-toolbar__group">
              <button
                type="button"
                className="df-btn df-btn--outline df-btn--sm"
                onClick={() => onSelectUser(null)}
              >
                ← All users
              </button>
              <div>
                <h2 className="adm-panel__title" style={{ fontSize: 20 }}>
                  {account.displayName || 'Unnamed User'}{' '}
                  <span
                    className="adm-mono"
                    style={{ fontWeight: 400, color: 'var(--df-ink-secondary)' }}
                  >
                    ({account.email})
                  </span>
                </h2>
                <p className="adm-panel__sub">
                  ID: <span className="adm-mono">{account.id}</span> · Created{' '}
                  {new Date(account.createdAt).toLocaleDateString()} · Last active{' '}
                  {formatRelativeTime(account.lastActiveAt)}
                </p>
              </div>
            </div>

            <div className="adm-toolbar__group">
              {isSuspended ? (
                <span className="df-badge df-badge--error">Suspended</span>
              ) : isDeleting ? (
                <span className="df-badge df-badge--warning">Deletion Scheduled</span>
              ) : account.emailVerifiedAt ? (
                <span className="df-badge df-badge--success">Verified Active</span>
              ) : (
                <span className="df-badge df-badge--warning">Unverified Email</span>
              )}
              <button
                type="button"
                className="df-btn df-btn--outline df-btn--sm"
                disabled={busyAction !== null}
                onClick={() => void handleExportJson(account.id)}
              >
                Export JSON
              </button>
            </div>
          </div>
        </section>

        {/* Per-User KPI Strip */}
        <div className="adm-kpi-grid">
          <KpiSparkCard
            label={`HTTP Requests (${range})`}
            value={formatCompact(telemetry.http.totalRequests)}
            status={telemetry.http.errorRatePct >= 10 ? 'warning' : 'good'}
            statusLabel={`${telemetry.http.errorRatePct}% err`}
            subtext={`P50 ${formatDuration(telemetry.http.p50LatencyMs)} · P95 ${formatDuration(telemetry.http.p95LatencyMs)}`}
            sparkData={telemetry.http.series.map((p) => p.total)}
            colorVar="var(--df-cat-1)"
          />
          <KpiSparkCard
            label={`Client Events (${range})`}
            value={formatCompact(telemetry.usage.totalEvents)}
            status={telemetry.usage.clientErrors > 0 ? 'warning' : 'good'}
            statusLabel={`${telemetry.usage.uniqueSessions} sessions`}
            subtext={`${telemetry.usage.clientErrors} client JS errors`}
            sparkData={telemetry.usage.series.map((p) => p.events)}
            colorVar="var(--df-cat-3)"
          />
          <KpiSparkCard
            label={`Glance AI Calls (${range})`}
            value={formatCompact(telemetry.ai.totalCalls)}
            status={telemetry.ai.errorCalls > 0 ? 'warning' : 'neutral'}
            statusLabel={`~${formatCompact(telemetry.ai.totalEstTokens)} tok`}
            subtext={`Avg ${formatDuration(telemetry.ai.avgDurationMs)} · ${telemetry.ai.totalActionsTriggered} actions`}
            sparkData={telemetry.ai.series.map((p) => p.calls)}
            colorVar="var(--df-cat-7)"
          />
          <KpiSparkCard
            label="Active Sessions & Devices"
            value={`${detail.activeSessionCount} / ${devices.filter((d) => d.approvalStatus === 'approved').length}`}
            status="neutral"
            statusLabel={`${devices.filter((d) => d.approvalStatus === 'pending').length} pending`}
            subtext={`Passkeys: ${passkeys.length} · TOTP: ${totp?.enabled ? 'On' : 'Off'} · Memory ${formatBytes(detail.assistantMemoryBytes)}`}
            colorVar="var(--df-cat-4)"
          />
        </div>

        {/* Per-User Charts */}
        <div className="adm-grid-2">
          <TimeSeriesChart
            title="Per-User API Activity & Errors"
            subtitle={`Requests and error volume for ${account.email} (${range})`}
            buckets={telemetry.http.series.map((p) => p.bucket)}
            series={[
              {
                id: 'req',
                label: 'HTTP Requests',
                color: 'var(--df-cat-1)',
                values: telemetry.http.series.map((p) => p.total),
                area: true,
              },
              {
                id: 'err',
                label: 'Errors',
                color: 'var(--df-status-critical)',
                values: telemetry.http.series.map((p) => p.errors4xx + p.errors5xx),
              },
            ]}
          />

          <TimeSeriesChart
            title="Per-User Client Usage & Sessions"
            subtitle={`Interactive telemetry beacons from /alpha (${range})`}
            buckets={telemetry.usage.series.map((p) => p.bucket)}
            series={[
              {
                id: 'ev',
                label: 'Usage Events',
                color: 'var(--df-cat-3)',
                values: telemetry.usage.series.map((p) => p.events),
                area: true,
              },
              {
                id: 'cerr',
                label: 'Client Errors',
                color: 'var(--df-status-warning)',
                values: telemetry.usage.series.map((p) => p.clientErrors),
              },
            ]}
          />
        </div>

        <div className="adm-grid-2">
          <RankedBarList
            title="Top Endpoints Used by This User"
            items={telemetry.http.topEndpoints.slice(0, 8).map((e) => ({
              id: `${e.method}:${e.route}`,
              label: `${e.method} ${e.route}`,
              value: e.count,
              meta: `P95 ${formatDuration(e.p95LatencyMs)}`,
            }))}
            emptyMessage="No HTTP requests recorded for this user in the selected window."
          />

          <RankedBarList
            title="Features & Events Used by This User"
            items={telemetry.usage.byEventType.slice(0, 8).map((e) => ({
              id: e.eventType,
              label: e.eventType,
              value: e.count,
            }))}
            emptyMessage="No client usage beacons recorded for this user yet."
          />
        </div>

        {/* Admin Actions & Preferences */}
        <div className="adm-grid-2">
          <section className="adm-panel" aria-label="Consolidated user controls">
            <div className="adm-panel__head">
              <div>
                <h3 className="adm-panel__title">Account Lifecycle &amp; Access Controls</h3>
                <p className="adm-panel__sub">
                  Every action is logged to the immutable admin audit trail
                </p>
              </div>
            </div>

            <div className="adm-field" style={{ marginBottom: 4 }}>
              <label htmlFor="adm-edit-name">Display name</label>
              <div className="adm-toolbar__group">
                <input
                  id="adm-edit-name"
                  className="adm-input"
                  style={{ flex: 1 }}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                />
                <button
                  type="button"
                  className="df-btn df-btn--primary df-btn--sm"
                  disabled={busyAction !== null || !editName.trim()}
                  onClick={() =>
                    void runUserAction('rename', async () => {
                      await adminApi.updateUser(account.id, { displayName: editName.trim() });
                      onToast('Display name updated.');
                    })
                  }
                >
                  Save name
                </button>
              </div>
            </div>

            <div className="adm-field" style={{ marginBottom: 4 }}>
              <label htmlFor="adm-suspend-reason">Suspension reason</label>
              <div className="adm-toolbar__group">
                <input
                  id="adm-suspend-reason"
                  className="adm-input"
                  style={{ flex: 1 }}
                  placeholder="Optional reason shown if suspended"
                  value={suspendReason}
                  onChange={(e) => setSuspendReason(e.target.value)}
                />
                {isSuspended ? (
                  <button
                    type="button"
                    className="df-btn df-btn--primary df-btn--sm"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runUserAction('unsuspend', async () => {
                        await adminApi.updateUser(account.id, { suspend: false });
                        onToast('Account unsuspended.');
                      })
                    }
                  >
                    Unsuspend account
                  </button>
                ) : (
                  <button
                    type="button"
                    className="df-btn df-btn--destructive df-btn--sm"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runUserAction('suspend', async () => {
                        await adminApi.updateUser(account.id, {
                          suspend: true,
                          suspendReason: suspendReason.trim() || 'Suspended by administrator',
                        });
                        onToast('Account suspended and sessions revoked.');
                      })
                    }
                  >
                    Suspend account
                  </button>
                )}
              </div>
            </div>

            <div className="adm-toolbar__group" style={{ marginTop: 6 }}>
              {!account.emailVerifiedAt && (
                <button
                  type="button"
                  className="df-btn df-btn--outline df-btn--sm"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runUserAction('verify', async () => {
                      await adminApi.updateUser(account.id, { forceVerify: true });
                      onToast('Email marked verified.');
                    })
                  }
                >
                  Force-verify email
                </button>
              )}

              <button
                type="button"
                className="df-btn df-btn--outline df-btn--sm"
                disabled={busyAction !== null}
                onClick={() =>
                  void runUserAction('revoke-sessions', async () => {
                    const r = await adminApi.revokeUserSessions(account.id);
                    onToast(`Revoked ${r.revokedCount} active refresh session(s).`);
                  })
                }
              >
                Revoke all sessions ({detail.activeSessionCount})
              </button>

              {totp?.enabled && (
                <button
                  type="button"
                  className="df-btn df-btn--outline df-btn--sm"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runUserAction('reset-totp', async () => {
                      await adminApi.resetUserTotp(account.id);
                      onToast('TOTP 2FA factor removed.');
                    })
                  }
                >
                  Reset TOTP 2FA
                </button>
              )}

              {isDeleting ? (
                <button
                  type="button"
                  className="df-btn df-btn--outline df-btn--sm"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runUserAction('cancel-delete', async () => {
                      await adminApi.manageUserDeletion(account.id, 'cancel');
                      onToast('Scheduled deletion cancelled.');
                    })
                  }
                >
                  Cancel scheduled deletion
                </button>
              ) : (
                <button
                  type="button"
                  className="df-btn df-btn--outline df-btn--sm"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runUserAction('schedule-delete', async () => {
                      await adminApi.manageUserDeletion(account.id, 'schedule', 30);
                      onToast('Account scheduled for deletion in 30 days.');
                    })
                  }
                >
                  Schedule 30d deletion
                </button>
              )}

              <button
                type="button"
                className="df-btn df-btn--destructive df-btn--sm"
                disabled={busyAction !== null}
                onClick={() => {
                  if (
                    !window.confirm(
                      `Permanently purge account ${account.email}? This deletes all devices, sessions, and preferences immediately and cannot be undone.`,
                    )
                  ) {
                    return;
                  }
                  void runUserAction('purge', async () => {
                    await adminApi.manageUserDeletion(account.id, 'purge');
                    onToast(`Purged account ${account.email}.`);
                    onSelectUser(null);
                  });
                }}
              >
                Purge permanently
              </button>
            </div>
          </section>

          <section className="adm-panel" aria-label="Synced preferences">
            <div className="adm-panel__head">
              <div>
                <h3 className="adm-panel__title">Synced Board Preferences &amp; Identity</h3>
                <p className="adm-panel__sub">
                  Encrypted memory stays opaque; only synced metadata is visible
                </p>
              </div>
            </div>
            <div className="adm-kv-grid">
              <div className="adm-kv">
                <span className="adm-kv__k">UI Mode</span>
                <span className="adm-kv__v">{preferences?.uiMode ?? 'simple'}</span>
              </div>
              <div className="adm-kv">
                <span className="adm-kv__k">City</span>
                <span className="adm-kv__v">{preferences?.city ?? 'nyc'}</span>
              </div>
              <div className="adm-kv">
                <span className="adm-kv__k">Alert Preset / Cap</span>
                <span className="adm-kv__v">
                  {preferences
                    ? `${preferences.alertPreset} · ${preferences.alertLimit}/day`
                    : 'Default'}
                </span>
              </div>
              <div className="adm-kv">
                <span className="adm-kv__k">Quiet Hours</span>
                <span className="adm-kv__v">
                  {preferences?.quietEnabled
                    ? `${preferences.quietStart}–${preferences.quietEnd}`
                    : 'Off'}
                </span>
              </div>
              <div className="adm-kv">
                <span className="adm-kv__k">OAuth Linked</span>
                <span className="adm-kv__v">
                  {identities.length > 0
                    ? identities.map((i) => i.provider).join(', ')
                    : 'Email / Passkey only'}
                </span>
              </div>
              <div className="adm-kv">
                <span className="adm-kv__k">
                  Interests ({preferences?.selectedInterests.length ?? 0})
                </span>
                <span className="adm-kv__v">
                  {preferences && preferences.selectedInterests.length > 0
                    ? preferences.selectedInterests.join(', ')
                    : 'None selected'}
                </span>
              </div>
            </div>
            {preferences && (
              <div className="adm-kv">
                <span className="adm-kv__k">Tuning Code</span>
                <span className="adm-kv__v adm-mono">{preferences.tuningCode}</span>
              </div>
            )}
          </section>
        </div>

        {/* Devices & Passkeys */}
        <div className="adm-grid-2">
          <section className="adm-panel" aria-label="Registered devices">
            <div className="adm-panel__head">
              <h3 className="adm-panel__title">Registered Devices ({devices.length})</h3>
            </div>
            {devices.length === 0 ? (
              <p className="adm-empty">No devices registered.</p>
            ) : (
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>Device</th>
                      <th>Status</th>
                      <th>Last seen</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {devices.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <strong>{d.label}</strong>
                          <div className="adm-panel__sub">
                            {d.platform.toUpperCase()} ·{' '}
                            <span className="adm-mono">{d.id.slice(0, 10)}</span>
                          </div>
                        </td>
                        <td>
                          <span
                            className={`df-badge ${
                              d.approvalStatus === 'approved'
                                ? 'df-badge--success'
                                : d.approvalStatus === 'pending'
                                  ? 'df-badge--warning'
                                  : 'df-badge--error'
                            }`}
                          >
                            {d.approvalStatus}
                          </span>
                        </td>
                        <td>{formatRelativeTime(d.lastSeenAt)}</td>
                        <td>
                          <div className="adm-toolbar__group">
                            {d.approvalStatus === 'pending' && (
                              <button
                                type="button"
                                className="df-btn df-btn--primary df-btn--sm"
                                disabled={busyAction !== null}
                                onClick={() =>
                                  void runUserAction('approve-device', async () => {
                                    await adminApi.approveUserDevice(account.id, d.id);
                                    onToast(`Approved device "${d.label}".`);
                                  })
                                }
                              >
                                Approve
                              </button>
                            )}
                            {d.approvalStatus !== 'revoked' && (
                              <button
                                type="button"
                                className="df-btn df-btn--outline df-btn--sm"
                                disabled={busyAction !== null}
                                onClick={() =>
                                  void runUserAction('revoke-device', async () => {
                                    await adminApi.revokeUserDevice(account.id, d.id);
                                    onToast(`Revoked device "${d.label}".`);
                                  })
                                }
                              >
                                Revoke
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="adm-panel" aria-label="Passkeys">
            <div className="adm-panel__head">
              <h3 className="adm-panel__title">Passkeys ({passkeys.length})</h3>
            </div>
            {passkeys.length === 0 ? (
              <p className="adm-empty">No WebAuthn passkeys registered.</p>
            ) : (
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>Label</th>
                      <th>Type</th>
                      <th>Last used</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {passkeys.map((pk) => (
                      <tr key={pk.id}>
                        <td>
                          <strong>{pk.label}</strong>
                          <div className="adm-panel__sub">Counter: {pk.counter}</div>
                        </td>
                        <td>
                          {pk.deviceType} {pk.backedUp ? '· synced' : ''}
                        </td>
                        <td>{formatRelativeTime(pk.lastUsedAt)}</td>
                        <td>
                          <button
                            type="button"
                            className="df-btn df-btn--outline df-btn--sm"
                            disabled={busyAction !== null}
                            onClick={() =>
                              void runUserAction('remove-passkey', async () => {
                                await adminApi.removeUserPasskey(account.id, pk.id);
                                onToast(`Removed passkey "${pk.label}".`);
                              })
                            }
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Tabbed Per-User Logs */}
        <section className="adm-panel" aria-label="Per-user activity logs">
          <div className="adm-panel__head">
            <h3 className="adm-panel__title">Per-User Activity &amp; Security History</h3>
            <fieldset className="adm-seg" aria-label="User log category">
              {(
                [
                  ['audit', `Security Audit (${detail.auditEvents.length})`],
                  ['http', `HTTP (${telemetry.recentHttp.length})`],
                  ['usage', `Client Usage (${telemetry.recentUsage.length})`],
                  ['ai', `Glance AI (${telemetry.recentAi.length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={detailLogTab === id}
                  onClick={() => setDetailLogTab(id)}
                >
                  {label}
                </button>
              ))}
            </fieldset>
          </div>

          {detailLogTab === 'audit' && (
            <div className="adm-table-wrap adm-table-wrap--compact">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Event</th>
                    <th>Device</th>
                    <th>Metadata</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.auditEvents.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="adm-empty">
                        No security audit events.
                      </td>
                    </tr>
                  ) : (
                    detail.auditEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="adm-mono">{new Date(ev.createdAt).toLocaleString()}</td>
                        <td>
                          <span className="df-badge df-badge--brand adm-mono">{ev.eventType}</span>
                        </td>
                        <td className="adm-mono">{ev.deviceId?.slice(0, 10) ?? '—'}</td>
                        <td className="adm-mono">{JSON.stringify(ev.metadata)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {detailLogTab === 'http' && (
            <div className="adm-table-wrap adm-table-wrap--compact">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Method</th>
                    <th>Route</th>
                    <th>Status</th>
                    <th className="adm-num">Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {telemetry.recentHttp.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="adm-empty">
                        No HTTP requests in this window.
                      </td>
                    </tr>
                  ) : (
                    telemetry.recentHttp.map((r) => (
                      <tr key={r.id}>
                        <td className="adm-mono">{new Date(r.createdAt).toLocaleString()}</td>
                        <td className="adm-mono">{r.method}</td>
                        <td className="adm-mono">{r.route}</td>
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
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {detailLogTab === 'usage' && (
            <div className="adm-table-wrap adm-table-wrap--compact">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Event</th>
                    <th>Surface</th>
                    <th>Metadata</th>
                  </tr>
                </thead>
                <tbody>
                  {telemetry.recentUsage.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="adm-empty">
                        No client usage events in this window.
                      </td>
                    </tr>
                  ) : (
                    telemetry.recentUsage.map((u) => (
                      <tr key={u.id}>
                        <td className="adm-mono">{new Date(u.createdAt).toLocaleString()}</td>
                        <td className="adm-mono">{u.eventType}</td>
                        <td>{u.surface}</td>
                        <td className="adm-mono">{JSON.stringify(u.metadata)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {detailLogTab === 'ai' && (
            <div className="adm-table-wrap adm-table-wrap--compact">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Kind</th>
                    <th>Provider / Model</th>
                    <th>Status</th>
                    <th className="adm-num">Tokens</th>
                    <th className="adm-num">Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {telemetry.recentAi.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="adm-empty">
                        No Glance AI calls in this window.
                      </td>
                    </tr>
                  ) : (
                    telemetry.recentAi.map((a) => (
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
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </>
    );
  }

  // ── User Directory Table ───────────────────────────────────────────────────
  return (
    <section className="adm-panel" aria-label="User directory">
      <div className="adm-panel__head">
        <div>
          <h2 className="adm-panel__title">User Directory &amp; Usage Intelligence ({total})</h2>
          <p className="adm-panel__sub">
            Select any user to open their 360° usage graphs, telemetry, security posture, and
            lifecycle actions
          </p>
        </div>
      </div>

      <div className="adm-toolbar">
        <div className="adm-toolbar__group" style={{ flex: 1, minWidth: 240 }}>
          <input
            type="search"
            className="adm-input"
            style={{ maxWidth: 340 }}
            placeholder="Search by email, display name, or account ID…"
            aria-label="Search users"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <fieldset className="adm-seg" aria-label="Filter users by status">
            {(
              [
                ['all', 'All'],
                ['active', 'Active'],
                ['suspended', 'Suspended'],
                ['deleting', 'Deleting'],
                ['unverified', 'Unverified'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={status === k}
                onClick={() => setStatus(k)}
              >
                {label}
              </button>
            ))}
          </fieldset>
        </div>
        <button
          type="button"
          className="df-btn df-btn--outline df-btn--sm"
          onClick={() => void loadList()}
        >
          Refresh
        </button>
      </div>

      {loadingList && users.length === 0 ? (
        <p className="adm-empty">Loading user accounts…</p>
      ) : users.length === 0 ? (
        <p className="adm-empty">No user accounts match the current filter.</p>
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Status</th>
                <th>Security &amp; Auth</th>
                <th className="adm-num">Devices</th>
                <th className="adm-num">Req (30d)</th>
                <th className="adm-num">Events</th>
                <th className="adm-num">AI</th>
                <th className="adm-num">Err</th>
                <th>Last active</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="adm-row-click" onClick={() => onSelectUser(u.id)}>
                  <td>
                    <strong>{u.displayName || 'Member'}</strong>
                    <div className="adm-panel__sub">
                      {u.email} · {u.city} ({u.uiMode})
                    </div>
                  </td>
                  <td>
                    {u.suspendedAt ? (
                      <span className="df-badge df-badge--error">Suspended</span>
                    ) : u.deletionScheduledFor ? (
                      <span className="df-badge df-badge--warning">Deleting</span>
                    ) : u.emailVerifiedAt ? (
                      <span className="df-badge df-badge--success">Active</span>
                    ) : (
                      <span className="df-badge df-badge--neutral">Unverified</span>
                    )}
                  </td>
                  <td>
                    <div className="adm-toolbar__group">
                      {u.passkeyCount > 0 && (
                        <span className="df-badge df-badge--brand">Passkey×{u.passkeyCount}</span>
                      )}
                      {u.totpEnabled && <span className="df-badge df-badge--info">TOTP</span>}
                      {u.oauthProviders.map((p) => (
                        <span key={p} className="df-badge df-badge--neutral">
                          {p}
                        </span>
                      ))}
                      {u.passkeyCount === 0 && !u.totpEnabled && u.oauthProviders.length === 0 && (
                        <span className="adm-panel__sub">Email OTP</span>
                      )}
                    </div>
                  </td>
                  <td className="adm-num">
                    {u.approvedDevices}
                    {u.pendingDevices > 0 ? ` (+${u.pendingDevices})` : ''}
                  </td>
                  <td className="adm-num">{u.requests30d.toLocaleString()}</td>
                  <td className="adm-num">{u.events30d.toLocaleString()}</td>
                  <td className="adm-num">{u.aiCalls30d.toLocaleString()}</td>
                  <td className="adm-num">{u.errors30d.toLocaleString()}</td>
                  <td>{formatRelativeTime(u.lastActiveAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
