import { type FormEvent, type JSX, useCallback, useEffect, useMemo, useState } from 'react';
import { useScenarios } from '../scenarios/scenariosStore';
import { useAuth } from '../state/authStore';
import { useBoard } from '../state/boardStore';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import { type ConnectionProviderSection, ConnectionsDialog } from './ConnectionsDialog';
import {
  type CanvasHubStatus,
  createGoogleCalendarEvent,
  createMicrosoftCalendarEvent,
  EMPTY_CANVAS_HUB_STATUS,
  EMPTY_GITHUB_HUB_STATUS,
  EMPTY_GOOGLE_HUB_STATUS,
  EMPTY_MICROSOFT_HUB_STATUS,
  EMPTY_SLACK_HUB_STATUS,
  fetchCanvasHubStatus,
  fetchCanvasUpcoming,
  fetchGithubActivity,
  fetchGithubHubStatus,
  fetchGoogleCalendarEvents,
  fetchGoogleClassroomUpcoming,
  fetchGoogleDriveRecent,
  fetchGoogleGmailSummary,
  fetchGoogleHubStatus,
  fetchIcsFeedEvents,
  fetchMicrosoftCalendarEvents,
  fetchMicrosoftDriveRecent,
  fetchMicrosoftHubStatus,
  fetchMicrosoftMailSummary,
  fetchMicrosoftTeamsSummary,
  fetchSlackHubStatus,
  fetchSlackSummary,
  findUpNextEvent,
  formatEventTime,
  type GithubHubStatus,
  type GoogleHubStatus,
  type HubAssignment,
  type HubCalendarEvent,
  type HubDriveFile,
  type HubEmailItem,
  type HubGithubItem,
  type HubSlackMention,
  type HubTeamsChat,
  type IcsSubscription,
  loadIcsSubscriptions,
  type MicrosoftHubStatus,
  mergeAndSortCalendarEvents,
  type SlackHubStatus,
  saveIcsSubscriptions,
} from './hubApi';
import { filterHubShortcuts, type HubToolCategory } from './hubData';
import { evaluateHubSalience } from './hubSalience';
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

function formatCalendarSource(ev: HubCalendarEvent): string {
  if (ev.feedLabel) return ev.feedLabel;
  if (ev.source === 'microsoft') return 'Outlook';
  if (ev.source === 'google') return 'Google';
  return 'ICS';
}

/**
 * Business & School Application Access Suite (`/hub`) — Phase 5.2 Waves S1–S2.
 * Four clean Bento pillars auto-scoped to the active Scenario (Personal | Work | School | ALL):
 * 1. Email & Triage (Gmail + Outlook)
 * 2. Calendar & Up Next (Google + Outlook + Teams Join + ICS)
 * 3. Messaging & Mentions (Teams chats + quick jump)
 * 4. Collaborative Corp/Edu Tools & LMS (Drive + OneDrive + Classroom + App Dock)
 */
export function HubView({
  onOpenGlancePrompt,
  onOpenScenarios,
  onNavigateLogin,
}: HubViewProps): JSX.Element {
  const { hasLiveSession, getAccessToken } = useAuth();
  const { state: boardState, toggleBookmark, setHubSignals } = useBoard();
  const { state: scenarioState } = useScenarios();

  const [googleStatus, setGoogleStatus] = useState<GoogleHubStatus>(EMPTY_GOOGLE_HUB_STATUS);
  const [microsoftStatus, setMicrosoftStatus] = useState<MicrosoftHubStatus>(
    EMPTY_MICROSOFT_HUB_STATUS,
  );
  const [canvasStatus, setCanvasStatus] = useState<CanvasHubStatus>(EMPTY_CANVAS_HUB_STATUS);
  const [slackStatus, setSlackStatus] = useState<SlackHubStatus>(EMPTY_SLACK_HUB_STATUS);
  const [githubStatus, setGithubStatus] = useState<GithubHubStatus>(EMPTY_GITHUB_HUB_STATUS);
  const [gmailEmails, setGmailEmails] = useState<readonly HubEmailItem[]>([]);
  const [outlookEmails, setOutlookEmails] = useState<readonly HubEmailItem[]>([]);
  const [gmailUnread, setGmailUnread] = useState(0);
  const [outlookUnread, setOutlookUnread] = useState(0);
  const [mailFilter, setMailFilter] = useState<'all' | 'gmail' | 'outlook'>('all');

  const [googleEvents, setGoogleEvents] = useState<readonly HubCalendarEvent[]>([]);
  const [microsoftEvents, setMicrosoftEvents] = useState<readonly HubCalendarEvent[]>([]);
  const [icsSubscriptions, setIcsSubscriptions] = useState<readonly IcsSubscription[]>(() =>
    loadIcsSubscriptions(),
  );
  const [icsEvents, setIcsEvents] = useState<readonly HubCalendarEvent[]>([]);
  const [googleDriveFiles, setGoogleDriveFiles] = useState<readonly HubDriveFile[]>([]);
  const [oneDriveFiles, setOneDriveFiles] = useState<readonly HubDriveFile[]>([]);
  const [classroomAssignments, setClassroomAssignments] = useState<readonly HubAssignment[]>([]);
  const [canvasAssignments, setCanvasAssignments] = useState<readonly HubAssignment[]>([]);
  const [githubItems, setGithubItems] = useState<readonly HubGithubItem[]>([]);
  const [teamsChats, setTeamsChats] = useState<readonly HubTeamsChat[]>([]);
  const [teamsAvailable, setTeamsAvailable] = useState(true);
  const [slackMentions, setSlackMentions] = useState<readonly HubSlackMention[]>([]);
  const [slackAvailable, setSlackAvailable] = useState(true);
  const [loading, setLoading] = useState(false);

  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [connectionsFocus, setConnectionsFocus] = useState<ConnectionProviderSection | null>(null);
  const [newEventOpen, setNewEventOpen] = useState(false);
  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventStart, setNewEventStart] = useState('');
  const [newEventProvider, setNewEventProvider] = useState<'google' | 'microsoft'>('google');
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
    const [gStatus, mStatus, cStatus, sStatus, ghStatus] = await Promise.all([
      fetchGoogleHubStatus(token),
      fetchMicrosoftHubStatus(token),
      fetchCanvasHubStatus(token),
      fetchSlackHubStatus(token),
      fetchGithubHubStatus(token),
    ]);
    setGoogleStatus(gStatus);
    setMicrosoftStatus(mStatus);
    setCanvasStatus(cStatus);
    setSlackStatus(sStatus);
    setGithubStatus(ghStatus);

    const tasks: Promise<void>[] = [];
    if (gStatus.connected && gStatus.gmail) {
      tasks.push(
        fetchGoogleGmailSummary(token).then((g) => {
          setGmailUnread(g.unreadEstimate);
          setGmailEmails(g.messages);
        }),
      );
    } else {
      setGmailUnread(0);
      setGmailEmails([]);
    }

    if (mStatus.connected && mStatus.mail) {
      tasks.push(
        fetchMicrosoftMailSummary(token).then((m) => {
          setOutlookUnread(m.unreadEstimate);
          setOutlookEmails(m.messages);
        }),
      );
    } else {
      setOutlookUnread(0);
      setOutlookEmails([]);
    }

    if (gStatus.connected && gStatus.calendar) {
      tasks.push(fetchGoogleCalendarEvents(token).then(setGoogleEvents));
    } else {
      setGoogleEvents([]);
    }

    if (mStatus.connected && mStatus.calendar) {
      tasks.push(fetchMicrosoftCalendarEvents(token).then(setMicrosoftEvents));
    } else {
      setMicrosoftEvents([]);
    }

    if (gStatus.connected && gStatus.drive) {
      tasks.push(fetchGoogleDriveRecent(token).then(setGoogleDriveFiles));
    } else {
      setGoogleDriveFiles([]);
    }

    if (mStatus.connected && mStatus.drive) {
      tasks.push(fetchMicrosoftDriveRecent(token).then(setOneDriveFiles));
    } else {
      setOneDriveFiles([]);
    }

    if (gStatus.connected && gStatus.classroom) {
      tasks.push(fetchGoogleClassroomUpcoming(token).then(setClassroomAssignments));
    } else {
      setClassroomAssignments([]);
    }

    if (cStatus.connected) {
      tasks.push(fetchCanvasUpcoming(token).then(setCanvasAssignments));
    } else {
      setCanvasAssignments([]);
    }

    if (ghStatus.connected) {
      tasks.push(fetchGithubActivity(token).then(setGithubItems));
    } else {
      setGithubItems([]);
    }

    if (mStatus.connected && mStatus.teams) {
      tasks.push(
        fetchMicrosoftTeamsSummary(token).then((t) => {
          setTeamsAvailable(t.available);
          setTeamsChats(t.chats);
        }),
      );
    } else {
      setTeamsAvailable(true);
      setTeamsChats([]);
    }

    if (sStatus.connected) {
      tasks.push(
        fetchSlackSummary(token).then((s) => {
          setSlackAvailable(s.available);
          setSlackMentions(s.mentions);
        }),
      );
    } else {
      setSlackAvailable(true);
      setSlackMentions([]);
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

  const openConnections = useCallback(
    (section?: ConnectionProviderSection): void => {
      setConnectionsFocus(section ?? null);
      setConnectionsOpen(true);
      void refreshHub();
    },
    [refreshHub],
  );

  // Refresh live provider posture when the user returns from another tab (e.g. /admin or OAuth).
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') {
        void refreshHub();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshHub]);

  const allDriveFiles = useMemo(() => {
    const combined = [...googleDriveFiles, ...oneDriveFiles];
    combined.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
    return combined;
  }, [googleDriveFiles, oneDriveFiles]);

  const assignments = useMemo(() => {
    const combined = [...classroomAssignments, ...canvasAssignments];
    combined.sort((a, b) => {
      if (!a.dueAt && !b.dueAt) return 0;
      if (!a.dueAt) return 1;
      if (!b.dueAt) return -1;
      return a.dueAt.localeCompare(b.dueAt);
    });
    return combined;
  }, [classroomAssignments, canvasAssignments]);

  useEffect(() => {
    if (allDriveFiles.length > 0 || assignments.length > 0 || githubItems.length > 0) {
      setCollabTab('activity');
    }
  }, [assignments.length, allDriveFiles.length, githubItems.length]);

  const allEmails = useMemo(() => {
    const combined = [...gmailEmails, ...outlookEmails];
    combined.sort((a, b) => {
      const ta = Date.parse(a.date);
      const tb = Date.parse(b.date);
      if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
      return b.date.localeCompare(a.date);
    });
    return combined;
  }, [gmailEmails, outlookEmails]);

  const filteredEmails = useMemo(
    () => (mailFilter === 'all' ? allEmails : allEmails.filter((m) => m.source === mailFilter)),
    [allEmails, mailFilter],
  );

  const hasAnyMailConnected =
    (googleStatus.connected && googleStatus.gmail) ||
    (microsoftStatus.connected && microsoftStatus.mail);
  const hasBothMailConnected =
    googleStatus.connected &&
    googleStatus.gmail &&
    microsoftStatus.connected &&
    microsoftStatus.mail;
  const unreadCount = gmailUnread + outlookUnread;

  const canCreateGoogle = googleStatus.connected && googleStatus.calendar;
  const canCreateMicrosoft = microsoftStatus.connected && microsoftStatus.calendar;
  const canCreateCalendarEvent = canCreateGoogle || canCreateMicrosoft;
  const effectiveEventProvider: 'google' | 'microsoft' =
    canCreateGoogle && canCreateMicrosoft
      ? newEventProvider
      : canCreateMicrosoft
        ? 'microsoft'
        : 'google';

  const allCalendarEvents = useMemo(
    () => mergeAndSortCalendarEvents([googleEvents, microsoftEvents, icsEvents]),
    [googleEvents, microsoftEvents, icsEvents],
  );
  const upNext = useMemo(() => findUpNextEvent(allCalendarEvents), [allCalendarEvents]);

  // Promote genuine high-salience Hub deviations into BoardEnginePort (calm when idle)
  useEffect(() => {
    setHubSignals(
      evaluateHubSalience({
        emails: allEmails,
        unreadCount,
        calendarEvents: allCalendarEvents,
        assignments,
        githubItems,
      }),
    );
  }, [allCalendarEvents, allEmails, assignments, githubItems, setHubSignals, unreadCount]);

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
    const res =
      effectiveEventProvider === 'microsoft'
        ? await createMicrosoftCalendarEvent(getAccessToken(), {
            summary: title,
            start: startDate.toISOString(),
            end: endDate.toISOString(),
            isOnlineMeeting: true,
          })
        : await createGoogleCalendarEvent(getAccessToken(), {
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
    const providerLabel =
      effectiveEventProvider === 'microsoft' ? 'Outlook Calendar' : 'Google Calendar';
    showToast(`Scheduled "${res.event.title}" on ${providerLabel}`);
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
          <button
            type="button"
            className="df-bento-pill-btn"
            onClick={() => openConnections('google')}
          >
            <span
              className={
                googleStatus.connected
                  ? 'df-hub-status-dot df-hub-status-dot--live'
                  : 'df-hub-status-dot'
              }
              aria-hidden="true"
            />
            <span>
              {googleStatus.connected
                ? `Google · ${googleStatus.email ?? 'Connected'}`
                : googleStatus.configured
                  ? 'Google · Connect'
                  : 'Google · Off'}
            </span>
          </button>
          <button
            type="button"
            className="df-bento-pill-btn"
            onClick={() => openConnections('microsoft')}
          >
            <span
              className={
                microsoftStatus.connected
                  ? 'df-hub-status-dot df-hub-status-dot--live'
                  : 'df-hub-status-dot'
              }
              aria-hidden="true"
            />
            <span>
              {microsoftStatus.connected
                ? `M365 · ${microsoftStatus.email ?? 'Connected'}`
                : microsoftStatus.configured
                  ? 'M365 · Connect'
                  : 'M365 · Off'}
            </span>
          </button>
          {canvasStatus.connected ? (
            <button
              type="button"
              className="df-bento-pill-btn"
              onClick={() => openConnections('canvas')}
            >
              <span className="df-hub-status-dot df-hub-status-dot--live" aria-hidden="true" />
              <span>Canvas · {canvasStatus.domain}</span>
            </button>
          ) : null}
          {slackStatus.connected ? (
            <button
              type="button"
              className="df-bento-pill-btn"
              onClick={() => openConnections('slack')}
            >
              <span className="df-hub-status-dot df-hub-status-dot--live" aria-hidden="true" />
              <span>Slack · {slackStatus.teamName ?? 'Connected'}</span>
            </button>
          ) : null}
          {githubStatus.connected ? (
            <button
              type="button"
              className="df-bento-pill-btn"
              onClick={() => openConnections('github')}
            >
              <span className="df-hub-status-dot df-hub-status-dot--live" aria-hidden="true" />
              <span>GitHub · @{githubStatus.login ?? 'Connected'}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="df-bento-pill-btn df-ws-tabular"
            onClick={() => openConnections('ics')}
          >
            <span>
              {icsSubscriptions.length} ICS {icsSubscriptions.length === 1 ? 'feed' : 'feeds'}
            </span>
          </button>
          <button
            type="button"
            className="df-bento-pill-btn"
            disabled={loading}
            onClick={() => void refreshHub()}
          >
            <Icon name="refresh-cw" size={14} />
            <span>{loading ? 'Syncing…' : 'Refresh'}</span>
          </button>
          <button type="button" className="df-bento-cta" onClick={() => openConnections()}>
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

          {hasBothMailConnected ? (
            <fieldset className="df-hub-tabs" aria-label="Filter mailbox provider">
              {(['all', 'gmail', 'outlook'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={mailFilter === tab}
                  onClick={() => setMailFilter(tab)}
                >
                  {tab === 'all' ? 'All mail' : tab === 'gmail' ? 'Gmail' : 'Outlook'}
                </button>
              ))}
            </fieldset>
          ) : null}

          {hasAnyMailConnected ? (
            filteredEmails.length > 0 ? (
              <div className="df-hub-list">
                {filteredEmails.map((msg) => (
                  <div key={`${msg.source}-${msg.id}`} className="df-hub-item">
                    <div className="df-hub-item__top">
                      <span className="df-hub-item__meta">{masked ? '••••' : msg.from}</span>
                      <span className="df-ws-badge">
                        {msg.source === 'outlook' ? 'Outlook' : 'Gmail'}
                      </span>
                    </div>
                    <h3 className="df-hub-item__title">{masked ? '••••' : msg.subject}</h3>
                    <p className="df-hub-item__snippet">
                      {masked ? 'Masked by Privacy Curtain' : msg.snippet}
                    </p>
                    <div className="df-hub-item__actions">
                      <a
                        className="df-bento-pill-btn"
                        href={msg.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span>Open thread</span>
                        <Icon name="arrow-up-right" size={13} />
                      </a>
                      <button
                        type="button"
                        className="df-bento-pill-btn"
                        onClick={() =>
                          toggleBookmark({
                            id: `email-${msg.source}-${msg.id}`,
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
                        className="df-bento-pill-btn"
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
                Connect Google Workspace or Microsoft 365 to triage unread headers & snippets right
                inside DayFlow without storing mail bodies on any server.
              </p>
              <div className="df-hub-item__actions">
                <button
                  type="button"
                  className="df-bento-cta"
                  onClick={() => openConnections('google')}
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
              {canCreateCalendarEvent ? (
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
                onClick={() => openConnections('ics')}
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
              <button type="submit" className="df-bento-cta">
                Schedule
              </button>
              {canCreateGoogle && canCreateMicrosoft ? (
                <fieldset className="df-hub-tabs" aria-label="Calendar provider">
                  <button
                    type="button"
                    className="df-cat-chip"
                    aria-pressed={newEventProvider === 'google'}
                    onClick={() => setNewEventProvider('google')}
                  >
                    Google
                  </button>
                  <button
                    type="button"
                    className="df-cat-chip"
                    aria-pressed={newEventProvider === 'microsoft'}
                    onClick={() => setNewEventProvider('microsoft')}
                  >
                    Outlook + Teams
                  </button>
                </fieldset>
              ) : null}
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
                    className="df-bento-cta"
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
                    className="df-bento-pill-btn"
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
                    <span className="df-ws-badge">{formatCalendarSource(ev)}</span>
                  </div>
                  <span className="df-hub-item__meta">{formatEventTime(ev.start, ev.allDay)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="df-hub-item">
              <p className="df-hub-item__snippet">
                Connect Google Calendar, Outlook Calendar, or paste any Canvas, Blackboard, or
                Outlook ICS calendar URL to see upcoming classes, deadlines, and 1-click meeting
                join links here.
              </p>
              <div className="df-hub-item__actions">
                <button
                  type="button"
                  className="df-bento-cta"
                  onClick={() => openConnections('ics')}
                >
                  Add ICS calendar
                </button>
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() => openConnections('google')}
                >
                  Connect Google / Outlook
                </button>
              </div>
            </div>
          )}
        </article>

        {/* Pillar 3: Messaging & Video Meetings */}
        <article className="df-bento-card df-hub-pillar" aria-label="Messaging and video">
          <div className="df-bento-card__head">
            <h2 className="df-bento-title">Messaging & video</h2>
            <span className="df-ws-badge df-ws-tabular">
              {teamsChats.length + slackMentions.length > 0
                ? `${teamsChats.length + slackMentions.length} threads`
                : 'Quick jump'}
            </span>
          </div>
          {teamsChats.length > 0 || slackMentions.length > 0 ? (
            <div className="df-hub-list">
              {slackMentions.map((m) => (
                <div key={`slack-${m.id}`} className="df-hub-item">
                  <div className="df-hub-item__top">
                    <span className="df-hub-item__meta">
                      {masked ? '••••' : `${m.sender} · ${m.channel}`}
                    </span>
                    <span className="df-ws-badge">Slack</span>
                  </div>
                  <p className="df-hub-item__snippet">
                    {masked ? 'Masked by Privacy Curtain' : m.text}
                  </p>
                  <div className="df-hub-item__actions">
                    <a
                      className="df-bento-pill-btn"
                      href={m.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>Open in Slack</span>
                      <Icon name="arrow-up-right" size={13} />
                    </a>
                  </div>
                </div>
              ))}
              {teamsChats.map((chat) => (
                <div key={`teams-${chat.id}`} className="df-hub-item">
                  <div className="df-hub-item__top">
                    <span className="df-hub-item__meta">
                      {masked ? '••••' : chat.sender || 'Teams'}
                    </span>
                    <span className="df-ws-badge">Teams</span>
                  </div>
                  <h3 className="df-hub-item__title">{masked ? '••••' : chat.title}</h3>
                  {chat.preview ? (
                    <p className="df-hub-item__snippet">
                      {masked ? 'Masked by Privacy Curtain' : chat.preview}
                    </p>
                  ) : null}
                  <div className="df-hub-item__actions">
                    <a
                      className="df-bento-pill-btn"
                      href={chat.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>Open in Teams</span>
                      <Icon name="arrow-up-right" size={13} />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {microsoftStatus.connected && microsoftStatus.teams && !teamsAvailable ? (
            <div className="df-hub-item">
              <p className="df-hub-item__snippet">
                Microsoft Teams live chat triage requires organization IT consent for Chat.Read.
                Teams meeting join links and quick launch below still work immediately.
              </p>
            </div>
          ) : null}
          {slackStatus.connected && !slackAvailable ? (
            <div className="df-hub-item">
              <p className="df-hub-item__snippet">
                Your Slack workspace restricts message search scopes. Use the quick-jump tile below
                to open Slack directly.
              </p>
            </div>
          ) : null}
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
          {!microsoftStatus.connected && !slackStatus.connected ? (
            <div className="df-hub-item">
              <p className="df-hub-item__snippet">
                Connect Slack or Microsoft 365 for calm mention &amp; chat triage without turning
                DayFlow into a noisy chat client.
              </p>
              <div className="df-hub-item__actions">
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() => openConnections('slack')}
                >
                  Connect Slack
                </button>
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() => openConnections('microsoft')}
                >
                  Connect Teams (M365)
                </button>
              </div>
            </div>
          ) : null}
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
                Live Activity ({allDriveFiles.length + assignments.length + githubItems.length})
              </button>
            </fieldset>
          </div>

          {collabTab === 'activity' ? (
            <div className="df-hub-list">
              {assignments.map((cw) => (
                <div key={`${cw.source}-${cw.id}`} className="df-hub-item df-hub-item--highlight">
                  <div className="df-hub-item__top">
                    <span className="df-ws-badge">
                      {cw.source === 'canvas' ? `Canvas · ${cw.courseName}` : cw.courseName}
                    </span>
                    <span className="df-hub-item__meta">
                      {cw.dueAt ? `Due ${formatEventTime(cw.dueAt, false)}` : 'No due date'}
                    </span>
                  </div>
                  <h3 className="df-hub-item__title">{masked ? '••••' : cw.title}</h3>
                  {cw.url ? (
                    <div className="df-hub-item__actions">
                      <a
                        className="df-bento-pill-btn"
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
              {githubItems.map((gh) => (
                <div key={gh.id} className="df-hub-item">
                  <div className="df-hub-item__top">
                    <span className="df-hub-item__meta">{masked ? '••••' : gh.repo}</span>
                    <span className="df-ws-badge">
                      {gh.kind === 'review'
                        ? 'PR Review'
                        : gh.kind === 'assigned'
                          ? 'Assigned'
                          : 'GitHub'}
                    </span>
                  </div>
                  <h3 className="df-hub-item__title">
                    {masked ? '••••' : `${gh.number ? `#${gh.number} ` : ''}${gh.title}`}
                  </h3>
                  <div className="df-hub-item__actions">
                    <a
                      className="df-bento-pill-btn"
                      href={gh.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>Open on GitHub</span>
                      <Icon name="arrow-up-right" size={13} />
                    </a>
                  </div>
                </div>
              ))}
              {allDriveFiles.map((file) => (
                <div key={`${file.source}-${file.id}`} className="df-hub-item">
                  <div className="df-hub-item__top">
                    <strong>{masked ? '••••' : file.name}</strong>
                    <span className="df-ws-badge">
                      {file.source === 'onedrive' ? 'OneDrive' : 'Google Drive'}
                    </span>
                  </div>
                  <div className="df-hub-item__actions">
                    {file.url ? (
                      <a
                        className="df-bento-pill-btn"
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
              {assignments.length === 0 &&
              githubItems.length === 0 &&
              allDriveFiles.length === 0 ? (
                <div className="df-hub-item">
                  <p className="df-hub-item__snippet">
                    Connect Canvas LMS, GitHub, Google Drive, OneDrive, or Google Classroom to see
                    live coursework, PR reviews, and recent files here.
                  </p>
                  <div className="df-hub-item__actions">
                    <button
                      type="button"
                      className="df-bento-cta"
                      onClick={() => openConnections('canvas')}
                    >
                      Connect Canvas LMS
                    </button>
                    <button
                      type="button"
                      className="df-bento-pill-btn"
                      onClick={() => openConnections('github')}
                    >
                      Connect GitHub
                    </button>
                    <button
                      type="button"
                      className="df-bento-pill-btn"
                      onClick={() => openConnections('google')}
                    >
                      Connect Drive / OneDrive
                    </button>
                  </div>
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
        onClose={() => {
          setConnectionsOpen(false);
          setConnectionsFocus(null);
        }}
        initialFocus={connectionsFocus}
        googleStatus={googleStatus}
        microsoftStatus={microsoftStatus}
        canvasStatus={canvasStatus}
        slackStatus={slackStatus}
        githubStatus={githubStatus}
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
