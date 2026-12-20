import { type FormEvent, type JSX, useCallback, useEffect, useMemo, useState } from 'react';
import { useScenarios } from '../scenarios/scenariosStore';
import { useAuth } from '../state/authStore';
import { useBoard } from '../state/boardStore';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import { ConnectionsDialog } from './ConnectionsDialog';
import {
  createGoogleCalendarEvent,
  EMPTY_GOOGLE_HUB_STATUS,
  fetchGoogleCalendarEvents,
  fetchGoogleClassroomUpcoming,
  fetchGoogleDriveRecent,
  fetchGoogleGmailSummary,
  fetchGoogleHubStatus,
  fetchIcsFeedEvents,
  findUpNextEvent,
  formatEventTime,
  type GoogleHubStatus,
  type HubAssignment,
  type HubCalendarEvent,
  type HubDriveFile,
  type HubEmailItem,
  type IcsSubscription,
  loadIcsSubscriptions,
  mergeAndSortCalendarEvents,
  saveIcsSubscriptions,
} from './hubApi';
import { filterHubShortcuts, type HubToolCategory } from './hubData';
import './hub.css';

export interface HubViewProps {
  readonly onOpenGlancePrompt: (prompt: string) => void;
  readonly onOpenScenarios: () => void;
  readonly onNavigateLogin: () => void;
}

const DOCK_CATEGORY_ORDER: readonly HubToolCategory[] = [
  'Email & calendar',
  'Messaging & video',
  'Docs & storage',
  'LMS & campus',
  'Projects & dev',
  'Payroll & HR',
];

/**
 * Business & School Application Access Suite (`/hub`) — Phase 5.2 Wave S1.
 * Four clean Bento pillars auto-scoped to the active Scenario (Personal | Work | School | ALL):
 * 1. Email & Triage  2. Calendar & Up Next  3. Messaging & Mentions  4. Collaborative Corp/Edu Tools & LMS
 */
export function HubView({
  onOpenGlancePrompt,
  onOpenScenarios,
  onNavigateLogin,
}: HubViewProps): JSX.Element {
  const { hasLiveSession, getAccessToken } = useAuth();
  const { state: boardState, toggleBookmark } = useBoard();
  const { state: scenarioState } = useScenarios();

  const [googleStatus, setGoogleStatus] = useState<GoogleHubStatus>(EMPTY_GOOGLE_HUB_STATUS);
  const [emails, setEmails] = useState<readonly HubEmailItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [googleEvents, setGoogleEvents] = useState<readonly HubCalendarEvent[]>([]);
  const [icsSubscriptions, setIcsSubscriptions] = useState<readonly IcsSubscription[]>(() =>
    loadIcsSubscriptions(),
  );
  const [icsEvents, setIcsEvents] = useState<readonly HubCalendarEvent[]>([]);
  const [driveFiles, setDriveFiles] = useState<readonly HubDriveFile[]>([]);
  const [assignments, setAssignments] = useState<readonly HubAssignment[]>([]);
  const [loading, setLoading] = useState(false);

  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [newEventOpen, setNewEventOpen] = useState(false);
  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventStart, setNewEventStart] = useState('');
  const [collabTab, setCollabTab] = useState<'activity' | 'dock'>('dock');

  const masked = boardState.tuning.privacy;
  const activeScenarios = scenarioState.active;

  const suiteTitle = activeScenarios.includes('all')
    ? 'Business & School Hub'
    : activeScenarios.length === 1 && activeScenarios[0] === 'work'
      ? 'Work Suite Hub'
      : activeScenarios.length === 1 && activeScenarios[0] === 'school'
        ? 'School Suite Hub'
        : 'Personal & Workspace Hub';

  const refreshHub = useCallback(async (): Promise<void> => {
    setLoading(true);
    const token = hasLiveSession ? getAccessToken() : null;
    const status = await fetchGoogleHubStatus(token);
    setGoogleStatus(status);

    const tasks: Promise<void>[] = [];
    if (status.connected && status.gmail) {
      tasks.push(
        fetchGoogleGmailSummary(token).then((g) => {
          setUnreadCount(g.unreadEstimate);
          setEmails(g.messages);
        }),
      );
    } else {
      setUnreadCount(0);
      setEmails([]);
    }

    if (status.connected && status.calendar) {
      tasks.push(fetchGoogleCalendarEvents(token).then(setGoogleEvents));
    } else {
      setGoogleEvents([]);
    }

    if (status.connected && status.drive) {
      tasks.push(fetchGoogleDriveRecent(token).then(setDriveFiles));
    } else {
      setDriveFiles([]);
    }

    if (status.connected && status.classroom) {
      tasks.push(fetchGoogleClassroomUpcoming(token).then(setAssignments));
    } else {
      setAssignments([]);
    }

    const scopedSubs = activeScenarios.includes('all')
      ? icsSubscriptions
      : icsSubscriptions.filter((s) => activeScenarios.includes(s.scenario));

    if (scopedSubs.length > 0) {
      tasks.push(
        Promise.all(scopedSubs.map((sub) => fetchIcsFeedEvents(token, sub))).then((lists) => {
          setIcsEvents(mergeAndSortCalendarEvents(lists));
        }),
      );
    } else {
      setIcsEvents([]);
    }

    await Promise.all(tasks);
    setLoading(false);
  }, [activeScenarios, getAccessToken, hasLiveSession, icsSubscriptions]);

  useEffect(() => {
    void refreshHub();
  }, [refreshHub]);

  useEffect(() => {
    if (driveFiles.length > 0 || assignments.length > 0) {
      setCollabTab('activity');
    }
  }, [assignments.length, driveFiles.length]);

  const allCalendarEvents = useMemo(
    () => mergeAndSortCalendarEvents([googleEvents, icsEvents]),
    [googleEvents, icsEvents],
  );
  const upNext = useMemo(() => findUpNextEvent(allCalendarEvents), [allCalendarEvents]);

  const shortcuts = useMemo(() => filterHubShortcuts(activeScenarios), [activeScenarios]);
  const messagingShortcuts = useMemo(
    () => shortcuts.filter((s) => s.category === 'Messaging & video'),
    [shortcuts],
  );

  const groupedDock = useMemo(() => {
    const groups: Array<{ category: HubToolCategory; items: typeof shortcuts }> = [];
    for (const cat of DOCK_CATEGORY_ORDER) {
      const items = shortcuts.filter((s) => s.category === cat);
      if (items.length > 0) groups.push({ category: cat, items });
    }
    return groups;
  }, [shortcuts]);

  const handleCreateEvent = async (ev: FormEvent): Promise<void> => {
    ev.preventDefault();
    const title = newEventTitle.trim();
    const startDate = newEventStart ? new Date(newEventStart) : null;
    if (!title || !startDate || !Number.isFinite(startDate.getTime())) {
      showToast('Enter an event title and valid start time');
      return;
    }
    const endDate = new Date(startDate.getTime() + 45 * 60_000);
    const res = await createGoogleCalendarEvent(getAccessToken(), {
      summary: title,
      start: startDate.toISOString(),
      end: endDate.toISOString(),
    });
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    setNewEventTitle('');
    setNewEventStart('');
    setNewEventOpen(false);
    showToast(`Scheduled "${res.event.title}" on Google Calendar`);
    void refreshHub();
  };

  return (
    <section className="df-hub" aria-label="Business and School Application Hub">
      <header className="df-hub-header">
        <div>
          <h1 className="df-hub-header__title">{suiteTitle}</h1>
          <p className="df-hub-header__sub">
            Email, calendar, messaging, LMS coursework, and collaborative Corp/Edu tools — scoped to{' '}
            <strong>
              {activeScenarios.includes('all') ? 'ALL scenarios' : activeScenarios.join(' + ')}
            </strong>
            .
          </p>
        </div>
        <div className="df-hub-header__actions">
          <span className="df-ws-badge">
            {googleStatus.connected
              ? `Google · ${googleStatus.email ?? 'Connected'}`
              : 'Google · Disconnected'}
          </span>
          <span className="df-ws-badge df-ws-tabular">
            {icsSubscriptions.length} ICS {icsSubscriptions.length === 1 ? 'feed' : 'feeds'}
          </span>
          <button
            type="button"
            className="df-bento-pill-btn"
            disabled={loading}
            onClick={() => void refreshHub()}
          >
            <Icon name="refresh-cw" size={14} />
            <span>{loading ? 'Syncing…' : 'Refresh'}</span>
          </button>
          <button type="button" className="df-bento-cta" onClick={() => setConnectionsOpen(true)}>
            <Icon name="sliders-horizontal" size={14} />
            <span>Manage Connections</span>
          </button>
        </div>
      </header>

      <div className="df-hub-grid">
        {/* Pillar 1: Email & Triage */}
        <article className="df-bento-card df-hub-pillar" aria-label="Email and triage">
          <div className="df-bento-card__head">
            <div className="df-bento-title-group">
              <h2 className="df-bento-title">Email & triage</h2>
              {unreadCount > 0 ? (
                <span className="df-ws-badge df-ws-tabular">{unreadCount} unread</span>
              ) : null}
            </div>
            <div className="df-bento-head-actions">
              <a
                className="df-bento-pill-btn"
                href="https://mail.google.com/"
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>Gmail</span>
                <Icon name="arrow-up-right" size={13} />
              </a>
              <a
                className="df-bento-pill-btn"
                href="https://outlook.office.com/mail/"
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>Outlook</span>
                <Icon name="arrow-up-right" size={13} />
              </a>
            </div>
          </div>

          {googleStatus.connected && googleStatus.gmail ? (
            emails.length > 0 ? (
              <div className="df-hub-list">
                {emails.map((msg) => (
                  <div key={msg.id} className="df-hub-item">
                    <div className="df-hub-item__top">
                      <span className="df-hub-item__meta">{masked ? '••••' : msg.from}</span>
                      <span className="df-ws-badge">Gmail</span>
                    </div>
                    <h3 className="df-hub-item__title">{masked ? '••••' : msg.subject}</h3>
                    <p className="df-hub-item__snippet">
                      {masked ? 'Masked by Privacy Curtain' : msg.snippet}
                    </p>
                    <div className="df-hub-item__actions">
                      <a
                        className="df-ws-action-btn"
                        href={msg.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span>Open thread</span>
                        <Icon name="arrow-up-right" size={13} />
                      </a>
                      <button
                        type="button"
                        className="df-ws-action-btn"
                        onClick={() =>
                          toggleBookmark({
                            id: `email-${msg.id}`,
                            parentId: 'hub-email',
                            watchName: 'Email triage',
                            kind: 'Tech & work',
                            source: msg.from,
                            mode: 'Board only',
                            headline: msg.subject,
                            dek: msg.snippet,
                            age: msg.date || 'Recent',
                            timestamp: Date.now(),
                            url: msg.url,
                          })
                        }
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="df-ws-action-btn"
                        onClick={() =>
                          onOpenGlancePrompt(
                            `Draft a concise, polite reply to "${msg.subject}" from ${msg.from}.`,
                          )
                        }
                      >
                        Draft with Glance
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="df-bento-muted">
                Inbox zero — no unread messages in your connected mailbox.
              </p>
            )
          ) : (
            <div className="df-hub-item">
              <p className="df-hub-item__snippet">
                Connect Google Workspace (or Microsoft 365 in Wave S2) to triage unread headers &
                snippets right inside DayFlow without storing mail bodies on any server.
              </p>
              <div className="df-hub-item__actions">
                <button
                  type="button"
                  className="df-bento-cta"
                  onClick={() => setConnectionsOpen(true)}
                >
                  Connect mailbox
                </button>
              </div>
            </div>
          )}
        </article>

        {/* Pillar 2: Calendar & Schedule */}
        <article className="df-bento-card df-hub-pillar" aria-label="Calendar and schedule">
          <div className="df-bento-card__head">
            <div className="df-bento-title-group">
              <h2 className="df-bento-title">Calendar & up next</h2>
              <span className="df-ws-badge df-ws-tabular">{allCalendarEvents.length} events</span>
            </div>
            <div className="df-bento-head-actions">
              {googleStatus.connected && googleStatus.calendar ? (
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() => setNewEventOpen((p) => !p)}
                >
                  <Icon name="plus" size={13} />
                  <span>New event</span>
                </button>
              ) : null}
              <button
                type="button"
                className="df-bento-pill-btn"
                onClick={() => setConnectionsOpen(true)}
              >
                <span>+ ICS feed</span>
              </button>
            </div>
          </div>

          {newEventOpen ? (
            <form className="df-hub-inline-form" onSubmit={(e) => void handleCreateEvent(e)}>
              <label>
                <span>Event title</span>
                <input
                  type="text"
                  className="df-ws-search-input"
                  placeholder="e.g. Project Sync"
                  value={newEventTitle}
                  onChange={(e) => setNewEventTitle(e.target.value)}
                />
              </label>
              <label>
                <span>Start time</span>
                <input
                  type="datetime-local"
                  className="df-ws-search-input"
                  value={newEventStart}
                  onChange={(e) => setNewEventStart(e.target.value)}
                />
              </label>
              <button type="submit" className="df-ws-action-btn df-ws-action-btn--primary">
                Schedule
              </button>
            </form>
          ) : null}

          {upNext ? (
            <div className="df-hub-item df-hub-item--highlight">
              <div className="df-hub-item__top">
                <span className="df-ws-badge">Up next</span>
                <span className="df-hub-item__meta">
                  {formatEventTime(upNext.start, upNext.allDay)}
                </span>
              </div>
              <h3 className="df-hub-item__title">{masked ? '••••' : upNext.title}</h3>
              {upNext.location ? (
                <p className="df-hub-item__meta">{masked ? '••••' : upNext.location}</p>
              ) : null}
              <div className="df-hub-item__actions">
                {upNext.meetingUrl ? (
                  <a
                    className="df-ws-action-btn df-ws-action-btn--primary"
                    href={upNext.meetingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>Join meeting</span>
                    <Icon name="arrow-up-right" size={13} />
                  </a>
                ) : null}
                {upNext.url ? (
                  <a
                    className="df-ws-action-btn"
                    href={upNext.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>Open event</span>
                    <Icon name="arrow-up-right" size={13} />
                  </a>
                ) : null}
              </div>
            </div>
          ) : null}

          {allCalendarEvents.length > 0 ? (
            <div className="df-hub-list">
              {allCalendarEvents.slice(0, 10).map((ev) => (
                <div key={`${ev.source}-${ev.id}-${ev.start}`} className="df-hub-item">
                  <div className="df-hub-item__top">
                    <strong>{masked ? '••••' : ev.title}</strong>
                    <span className="df-ws-badge">{ev.feedLabel ?? ev.source}</span>
                  </div>
                  <span className="df-hub-item__meta">{formatEventTime(ev.start, ev.allDay)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="df-hub-item">
              <p className="df-hub-item__snippet">
                Connect Google Calendar or paste any Canvas, Blackboard, or Outlook ICS calendar URL
                to see upcoming classes, deadlines, and 1-click meeting join links here.
              </p>
            </div>
          )}
        </article>

        {/* Pillar 3: Messaging & Video Meetings */}
        <article className="df-bento-card df-hub-pillar" aria-label="Messaging and video">
          <div className="df-bento-card__head">
            <h2 className="df-bento-title">Messaging & video</h2>
            <span className="df-ws-badge">Quick jump</span>
          </div>
          <div className="df-hub-dock-grid">
            {messagingShortcuts.map((app) => (
              <a
                key={app.id}
                href={app.url}
                target="_blank"
                rel="noopener noreferrer"
                className="df-hub-app-tile"
              >
                <strong>{app.name}</strong>
                <small>{app.subtitle}</small>
              </a>
            ))}
          </div>
          <div className="df-hub-item">
            <p className="df-hub-item__snippet">
              Live Slack unread mentions and Microsoft Teams chat triage arrive in Waves S2–S3 while
              keeping DayFlow calm and notification-budgeted.
            </p>
          </div>
        </article>

        {/* Pillar 4: Collaborative Corp/Edu Tools & LMS */}
        <article className="df-bento-card df-hub-pillar" aria-label="Collaborative tools and LMS">
          <div className="df-bento-card__head">
            <h2 className="df-bento-title">Collab & LMS tools</h2>
            <fieldset className="df-hub-tabs" aria-label="Collaborative tools view">
              <button
                type="button"
                className="df-cat-chip"
                aria-pressed={collabTab === 'dock'}
                onClick={() => setCollabTab('dock')}
              >
                App Dock ({shortcuts.length})
              </button>
              <button
                type="button"
                className="df-cat-chip"
                aria-pressed={collabTab === 'activity'}
                onClick={() => setCollabTab('activity')}
              >
                Live Activity ({driveFiles.length + assignments.length})
              </button>
            </fieldset>
          </div>

          {collabTab === 'activity' ? (
            <div className="df-hub-list">
              {assignments.map((cw) => (
                <div key={cw.id} className="df-hub-item df-hub-item--highlight">
                  <div className="df-hub-item__top">
                    <span className="df-ws-badge">{cw.courseName}</span>
                    <span className="df-hub-item__meta">
                      {cw.dueAt ? `Due ${formatEventTime(cw.dueAt, false)}` : 'No due date'}
                    </span>
                  </div>
                  <h3 className="df-hub-item__title">{masked ? '••••' : cw.title}</h3>
                  {cw.url ? (
                    <div className="df-hub-item__actions">
                      <a
                        className="df-ws-action-btn"
                        href={cw.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span>Open assignment</span>
                        <Icon name="arrow-up-right" size={13} />
                      </a>
                    </div>
                  ) : null}
                </div>
              ))}
              {driveFiles.map((file) => (
                <div key={file.id} className="df-hub-item">
                  <div className="df-hub-item__top">
                    <strong>{masked ? '••••' : file.name}</strong>
                    <span className="df-ws-badge">Drive</span>
                  </div>
                  <div className="df-hub-item__actions">
                    {file.url ? (
                      <a
                        className="df-ws-action-btn"
                        href={file.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span>Open file</span>
                        <Icon name="arrow-up-right" size={13} />
                      </a>
                    ) : null}
                  </div>
                </div>
              ))}
              {assignments.length === 0 && driveFiles.length === 0 ? (
                <div className="df-hub-item">
                  <p className="df-hub-item__snippet">
                    Connect Google Drive & Classroom in Manage Connections to see recent documents
                    and upcoming coursework here.
                  </p>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="df-hub-dock-groups">
              {groupedDock.map(({ category, items }) => (
                <div key={category}>
                  <h3 className="df-hub-dock-label">{category}</h3>
                  <div className="df-hub-dock-grid">
                    {items.map((app) => (
                      <a
                        key={app.id}
                        href={app.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="df-hub-app-tile"
                      >
                        <strong>{app.name}</strong>
                        <small>{app.subtitle}</small>
                      </a>
                    ))}
                  </div>
                </div>
              ))}
              {scenarioState.customServices.length > 0 ? (
                <div>
                  <h3 className="df-hub-dock-label">Custom Org & Campus Portals</h3>
                  <div className="df-hub-dock-grid">
                    {scenarioState.customServices.map((portal) => (
                      <a
                        key={portal.id}
                        href={portal.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="df-hub-app-tile"
                      >
                        <strong>{portal.name}</strong>
                        <small>{portal.scenarioHint}</small>
                      </a>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="df-hub-item__actions">
                <button type="button" className="df-bento-pill-btn" onClick={onOpenScenarios}>
                  <Icon name="plus" size={14} />
                  <span>Add custom corp / campus portal</span>
                </button>
              </div>
            </div>
          )}
        </article>
      </div>

      <ConnectionsDialog
        open={connectionsOpen}
        onClose={() => setConnectionsOpen(false)}
        googleStatus={googleStatus}
        icsSubscriptions={icsSubscriptions}
        onSaveIcsSubscriptions={(next) => {
          saveIcsSubscriptions(next);
          setIcsSubscriptions(next);
        }}
        onRefresh={() => void refreshHub()}
        onNavigateLogin={onNavigateLogin}
      />
    </section>
  );
}
