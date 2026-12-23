import { type JSX, useMemo } from 'react';
import { formatEventTime, type HubCalendarEvent } from '../hub/hubApi';
import { Icon } from '../ui/Icon';
import type { GlanceHubSnapshot } from './glanceHubEngine';
import { computeOverlappingEventIds } from './glanceMeetingPrep';
import type { GlanceTask, GlanceTimer, GlanceWaitingOnItem } from './glanceStore';

export interface GlanceRailProps {
  readonly snapshot: GlanceHubSnapshot | null;
  readonly loading: boolean;
  readonly privacyCurtain: boolean;
  readonly tasks: readonly GlanceTask[];
  readonly waitingOn: readonly GlanceWaitingOnItem[];
  readonly timers: readonly GlanceTimer[];
  readonly nowTick: number;
  readonly onRefreshHub: () => void;
  readonly onPrepMeeting: (event: HubCalendarEvent) => void;
  readonly onToggleTask: (taskId: string) => void;
  readonly onToggleWaitingOn: (waitId: string) => void;
  readonly onCancelTimer: (timerId: string) => void;
  readonly onRunQuickAction: (prompt: string) => void;
}

function safeHttpsHost(rawUrl: string | undefined): { href: string; host: string } | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    return { href: parsed.toString(), host: parsed.hostname.replace(/^www\./i, '').toLowerCase() };
  } catch {
    return null;
  }
}

function formatCountdown(endsAt: number, now: number): string {
  const rem = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const h = Math.floor(rem / 3600);
  const m = Math.floor((rem % 3600) / 60);
  const s = rem % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Right Live Context Rail shown inside the Expanded Chief-of-Staff Modal.
 * Displays Today's Schedule (with conflict badges + 1-click Prep/Join),
 * Priority Tasks & Waiting-On commitments, Active Timers, and Connected Hub Pulse.
 */
export function GlanceRail({
  snapshot,
  loading,
  privacyCurtain,
  tasks,
  waitingOn,
  timers,
  nowTick,
  onRefreshHub,
  onPrepMeeting,
  onToggleTask,
  onToggleWaitingOn,
  onCancelTimer,
  onRunQuickAction,
}: GlanceRailProps): JSX.Element {
  const upcomingEvents = useMemo(() => (snapshot?.events ?? []).slice(0, 6), [snapshot?.events]);
  const overlappingIds = useMemo(
    () => computeOverlappingEventIds(upcomingEvents),
    [upcomingEvents],
  );
  const unavailableSources = useMemo(
    () => (snapshot?.sources ?? []).filter((s) => s.status === 'unavailable'),
    [snapshot?.sources],
  );

  const openTasks = useMemo(
    () =>
      tasks
        .filter((t) => !t.done)
        .sort((a, b) => (a.priority === 'high' ? -1 : b.priority === 'high' ? 1 : 0))
        .slice(0, 5),
    [tasks],
  );
  const openWaiting = useMemo(
    () => waitingOn.filter((w) => w.status === 'open').slice(0, 4),
    [waitingOn],
  );

  const freshnessLabel = useMemo(() => {
    if (!snapshot) return 'Not hydrated yet';
    const ageSec = Math.max(0, Math.round((nowTick - snapshot.fetchedAt) / 1000));
    if (ageSec < 10) return 'Updated just now';
    if (ageSec < 60) return `Updated ${ageSec}s ago`;
    return `Updated ${Math.round(ageSec / 60)}m ago`;
  }, [nowTick, snapshot]);

  return (
    <aside className="df-glance-rail" aria-label="Chief of Staff live context">
      <div className="df-glance-rail__head">
        <div>
          <h3>Live Context</h3>
          <small className="df-bento-muted">
            {privacyCurtain ? 'Privacy Curtain active' : freshnessLabel}
          </small>
        </div>
        <button
          type="button"
          className="df-glance-chip"
          disabled={loading || privacyCurtain}
          onClick={onRefreshHub}
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {privacyCurtain ? (
        <section className="df-glance-card">
          <h3>Privacy Curtain Active</h3>
          <p className="df-bento-muted">
            Schedule titles, mail headers, tasks, Waiting-On items, and Meeting Prep are masked
            while Privacy Curtain (<code>P</code>) is enabled.
          </p>
        </section>
      ) : (
        <>
          {unavailableSources.length > 0 ? (
            <div className="df-glance-rail-warn" role="status">
              <strong>Unavailable sources:</strong>{' '}
              {unavailableSources
                .map((u) => `${u.source} (${u.reason ?? 'unavailable'})`)
                .join(', ')}
            </div>
          ) : null}

          <section className="df-glance-card">
            <div className="df-glance-row">
              <h3>Up Next & Schedule</h3>
              <span className="df-glance-badge">{upcomingEvents.length}</span>
            </div>
            {upcomingEvents.length === 0 ? (
              <p className="df-bento-muted">
                {snapshot
                  ? unavailableSources.length > 0
                    ? 'Some calendars were unavailable — check above.'
                    : 'No upcoming meetings found across connected calendars.'
                  : 'Click Refresh to pull connected calendars.'}
              </p>
            ) : (
              upcomingEvents.map((ev) => {
                const join = safeHttpsHost(ev.meetingUrl);
                const hasConflict = overlappingIds.has(ev.id);
                return (
                  <div key={ev.id} className="df-glance-rail-event">
                    <div className="df-glance-rail-event__top">
                      <strong>{ev.title}</strong>
                      {hasConflict ? (
                        <span className="df-glance-badge df-glance-badge--warn">Conflict</span>
                      ) : null}
                    </div>
                    <div className="df-bento-muted">
                      {formatEventTime(ev.start, ev.allDay)}
                      {ev.location ? ` · ${ev.location}` : ''}
                    </div>
                    <div className="df-glance-rail-event__actions">
                      <button
                        type="button"
                        className="df-glance-chip"
                        onClick={() => onPrepMeeting(ev)}
                      >
                        Prep
                      </button>
                      {join ? (
                        <a
                          href={join.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="df-glance-chip df-glance-chip--link"
                          title={`Join meeting on ${join.host}`}
                        >
                          Join ({join.host})
                        </a>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </section>

          <section className="df-glance-card">
            <div className="df-glance-row">
              <h3>Priority Tasks & Waiting On</h3>
              <span className="df-glance-badge">{openTasks.length + openWaiting.length}</span>
            </div>
            {openTasks.length === 0 && openWaiting.length === 0 ? (
              <p className="df-bento-muted">No open tasks or Waiting-On items.</p>
            ) : (
              <>
                {openTasks.map((task) => (
                  <div key={task.id} className="df-glance-row">
                    <button
                      type="button"
                      className="df-glance-toast__btn"
                      onClick={() => onToggleTask(task.id)}
                    >
                      ○ {task.text}
                      {task.priority === 'high' ? ' · High' : ''}
                    </button>
                  </div>
                ))}
                {openWaiting.map((w) => (
                  <div key={w.id} className="df-glance-row">
                    <button
                      type="button"
                      className="df-glance-toast__btn"
                      onClick={() => onToggleWaitingOn(w.id)}
                    >
                      ⏳ <strong>{w.person}:</strong> {w.item}
                    </button>
                  </div>
                ))}
              </>
            )}
          </section>

          {timers.length > 0 ? (
            <section className="df-glance-card">
              <h3>Active Timers</h3>
              {timers.map((tm) => (
                <div key={tm.id} className="df-glance-row">
                  <span>
                    <strong>{tm.label}</strong> ·{' '}
                    {tm.endsAt <= nowTick ? 'Done!' : formatCountdown(tm.endsAt, nowTick)}
                  </span>
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label={`Cancel timer ${tm.label}`}
                    onClick={() => onCancelTimer(tm.id)}
                  >
                    <Icon name="x" size={13} />
                  </button>
                </div>
              ))}
            </section>
          ) : null}

          <section className="df-glance-card">
            <h3>Connected Hub Pulse</h3>
            <div className="df-glance-pulse-grid">
              <div className="df-glance-pulse-tile">
                <strong>{snapshot?.unreadMailCount ?? 0}</strong>
                <span>Unread Mail</span>
              </div>
              <div className="df-glance-pulse-tile">
                <strong>{(snapshot?.slack.length ?? 0) + (snapshot?.teams.length ?? 0)}</strong>
                <span>Chat Pings</span>
              </div>
              <div className="df-glance-pulse-tile">
                <strong>{snapshot?.github.length ?? 0}</strong>
                <span>GitHub PRs</span>
              </div>
              <div className="df-glance-pulse-tile">
                <strong>{snapshot?.assignments.length ?? 0}</strong>
                <span>Deadlines</span>
              </div>
            </div>
            <div className="df-glance-followups">
              <button
                type="button"
                className="df-glance-chip"
                onClick={() => onRunQuickAction('/brief')}
              >
                Morning Brief
              </button>
              <button
                type="button"
                className="df-glance-chip"
                onClick={() => onRunQuickAction('/inbox')}
              >
                Inbox Triage
              </button>
              <button
                type="button"
                className="df-glance-chip"
                onClick={() =>
                  onRunQuickAction(
                    'Give me a concise End-of-Day wrap: unfinished tasks, Waiting-On follow-ups, and tomorrow’s first commitment.',
                  )
                }
              >
                EOD Wrap
              </button>
            </div>
          </section>
        </>
      )}
    </aside>
  );
}
