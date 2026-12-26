import { type JSX, useCallback, useEffect, useState } from 'react';
import { AdminApiError } from '../api';
import {
  type AgeBand,
  type AgeReview,
  type MessengerHealth,
  messengerAdminApi,
  type OpenedReport,
  type ReportSummary,
} from '../messengerApi';

const HOLD_DAYS = 90;
const AGE_BANDS: readonly AgeBand[] = ['13-15', '16-17', '18+'];

const COUNT_LABELS: Readonly<Record<string, string>> = {
  people: 'People with messaging',
  matrixDevices: 'Signed-in devices',
  openReports: 'Open reports',
  openChildSafetyReports: 'Open child-safety reports',
  oldestOpenReportSeconds: 'Oldest open report (s)',
  ageReviews: 'Age reviews waiting',
  pendingRevocations: 'Sessions still to end',
  oldestRevocationSeconds: 'Oldest of those (s)',
  pendingRoomJobs: 'Rooms still to leave',
  pendingErasures: 'Accounts still to erase',
  oldestErasureSeconds: 'Oldest of those (s)',
};

const when = (iso: string): string => new Date(iso).toLocaleString();

export function MessengerPanel({
  onToast,
}: {
  readonly onToast: (msg: string) => void;
}): JSX.Element {
  const [health, setHealth] = useState<MessengerHealth | null>(null);
  const [status, setStatus] = useState<'open' | 'closed'>('open');
  const [reports, setReports] = useState<readonly ReportSummary[]>([]);
  const [reviews, setReviews] = useState<readonly AgeReview[]>([]);
  const [opened, setOpened] = useState<{ id: string; content: OpenedReport } | null>(null);
  const [isOff, setOff] = useState(false);

  const fail = useCallback(
    (err: unknown) => onToast(err instanceof AdminApiError ? err.message : 'The request failed.'),
    [onToast],
  );

  const load = useCallback(async () => {
    try {
      const [nextHealth, queue, waiting] = await Promise.all([
        messengerAdminApi.health(),
        messengerAdminApi.reports(status),
        messengerAdminApi.ageReviews(),
      ]);
      setHealth(nextHealth);
      setReports(queue.reports);
      setReviews(waiting.reviews);
    } catch (err) {
      // While the messenger is off its routes do not exist.
      if (err instanceof AdminApiError && err.status === 404) setOff(true);
      else fail(err);
    }
  }, [status, fail]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (work: () => Promise<unknown>, done: string): Promise<void> => {
    try {
      await work();
      onToast(done);
      await load();
    } catch (err) {
      fail(err);
    }
  };

  const open = async (id: string): Promise<void> => {
    if (!window.confirm('Opening a report is recorded with your name. Open it?')) return;
    try {
      setOpened({ id, content: await messengerAdminApi.openReport(id) });
    } catch (err) {
      fail(err);
    }
  };

  const turnOff = (accountId: string): void => {
    if (!window.confirm('Turn messaging off for this account and end its sessions?')) return;
    void act(() => messengerAdminApi.messagingOff(accountId), 'Messaging is off for the account.');
  };

  if (isOff) {
    return <p className="adm-empty">The messenger is switched off.</p>;
  }

  return (
    <>
      <section className="adm-panel" aria-label="Messenger health">
        <div className="adm-panel__head">
          <h2 className="adm-panel__title">Health</h2>
          <button type="button" className="df-btn df-btn--outline df-btn--sm" onClick={load}>
            Refresh
          </button>
        </div>
        <p className="adm-panel__sub">
          Counts only. Admins cannot see messages, files, contacts or rooms.
        </p>
        {health && (
          <div className="adm-kv-grid">
            <div className="adm-kv">
              <span className="adm-kv__k">Homeserver</span>
              <span className="adm-kv__v">{health.homeserverUp ? 'Answers' : 'No answer'}</span>
            </div>
            {Object.entries({ ...health.counts, ...health.limits }).map(([name, value]) => (
              <div className="adm-kv" key={name}>
                <span className="adm-kv__k">{COUNT_LABELS[name] ?? name}</span>
                <span className="adm-kv__v">{String(value ?? '–')}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="adm-panel" aria-label="Report queue">
        <div className="adm-panel__head">
          <h2 className="adm-panel__title">Reports</h2>
          <select
            className="adm-select"
            aria-label="Which reports"
            value={status}
            onChange={(e) => setStatus(e.target.value === 'closed' ? 'closed' : 'open')}
          >
            <option value="open">Open</option>
            <option value="closed">Closed</option>
          </select>
        </div>
        <p className="adm-panel__sub">
          Child safety first, then the oldest. Opening one is recorded.
        </p>
        {reports.length === 0 ? (
          <p className="adm-empty">No {status} reports.</p>
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Received</th>
                  <th>Category</th>
                  <th>Messages</th>
                  <th>Reported account</th>
                  <th>Hold until</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id}>
                    <td>{when(r.createdAt)}</td>
                    <td>{r.category}</td>
                    <td className="adm-num">{r.messageCount}</td>
                    <td className="adm-mono">{r.reportedAccountId ?? 'unknown'}</td>
                    <td>{r.legalHoldUntil ? when(r.legalHoldUntil) : '–'}</td>
                    <td>
                      <button
                        type="button"
                        className="df-btn df-btn--outline df-btn--sm"
                        onClick={() => void open(r.id)}
                      >
                        Open
                      </button>
                      {!r.closedAt && (
                        <button
                          type="button"
                          className="df-btn df-btn--outline df-btn--sm"
                          onClick={() =>
                            void act(() => messengerAdminApi.closeReport(r.id), 'Report closed.')
                          }
                        >
                          Close
                        </button>
                      )}
                      <button
                        type="button"
                        className="df-btn df-btn--outline df-btn--sm"
                        onClick={() =>
                          void act(
                            () =>
                              messengerAdminApi.holdReport(
                                r.id,
                                r.legalHoldUntil
                                  ? null
                                  : new Date(Date.now() + HOLD_DAYS * 86_400_000).toISOString(),
                              ),
                            r.legalHoldUntil ? 'Hold released.' : `Held for ${HOLD_DAYS} days.`,
                          )
                        }
                      >
                        {r.legalHoldUntil ? 'Release hold' : `Hold ${HOLD_DAYS} days`}
                      </button>
                      {r.reportedAccountId && (
                        <button
                          type="button"
                          className="df-btn df-btn--outline df-btn--sm"
                          onClick={() => turnOff(r.reportedAccountId ?? '')}
                        >
                          Messaging off
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {opened && (
          <div>
            <div className="adm-panel__head">
              <h3 className="adm-panel__title">Report {opened.id}</h3>
              <button
                type="button"
                className="df-btn df-btn--outline df-btn--sm"
                onClick={() => setOpened(null)}
              >
                Hide
              </button>
            </div>
            <p className="adm-panel__sub">{opened.content.notice}</p>
            <p>{opened.content.report.reason}</p>
            {/* Text only: nothing here is rendered as markup or opened as a link. */}
            <pre className="adm-pre">
              {opened.content.report.messages
                .map(
                  (m) =>
                    `${when(m.sentAt)}  ${m.senderId}${m.isShortened ? '  (shortened)' : ''}\n${m.text}`,
                )
                .join('\n\n')}
            </pre>
          </div>
        )}
      </section>

      <section className="adm-panel" aria-label="Age reviews">
        <div className="adm-panel__head">
          <h2 className="adm-panel__title">Accounts with messaging off</h2>
        </div>
        {reviews.length === 0 ? (
          <p className="adm-empty">Nothing is waiting.</p>
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Since</th>
                  <th>Account</th>
                  <th>Age band (before)</th>
                  <th>Set age band and turn on</th>
                </tr>
              </thead>
              <tbody>
                {reviews.map((r) => (
                  <tr key={r.accountId}>
                    <td>{when(r.reviewSince)}</td>
                    <td className="adm-mono">{r.accountId}</td>
                    <td>
                      {r.ageBand} ({r.previousBand ?? '–'})
                    </td>
                    <td>
                      {AGE_BANDS.map((band) => (
                        <button
                          type="button"
                          key={band}
                          className="df-btn df-btn--outline df-btn--sm"
                          onClick={() =>
                            void act(
                              () => messengerAdminApi.setAgeBand(r.accountId, band),
                              `Age band set to ${band}.`,
                            )
                          }
                        >
                          {band}
                        </button>
                      ))}
                    </td>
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
