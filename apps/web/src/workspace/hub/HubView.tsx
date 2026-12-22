import { type FormEvent, type JSX, useCallback, useEffect, useMemo, useState } from 'react';
import { useScenarios } from '../scenarios/scenariosStore';
import { useAuth } from '../state/authStore';
import { useBoard } from '../state/boardStore';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import { CalendarStudio } from './CalendarStudio';
import { type ConnectionProviderSection, ConnectionsDialog } from './ConnectionsDialog';
import {
  type CanvasHubStatus,
  createGoogleCalendarEvent,
  createMicrosoftCalendarEvent,
  EMPTY_CANVAS_HUB_STATUS,
  EMPTY_GITHUB_HUB_STATUS,
  EMPTY_GOOGLE_HUB_STATUS,
  EMPTY_IMAP_HUB_STATUS,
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
  fetchImapHubStatus,
  fetchImapMailSummary,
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
  type HubMailFolder,
  type HubSlackMention,
  type HubTeamsChat,
  type IcsSubscription,
  type ImapHubStatus,
  loadIcsSubscriptions,
  type MicrosoftHubStatus,
  mergeAndSortCalendarEvents,
  type SlackHubStatus,
  saveIcsSubscriptions,
} from './hubApi';
import { filterHubShortcuts, type HubToolCategory } from './hubData';
import { evaluateHubSalience } from './hubSalience';
import {
  addLocalDays,
  classifyEmail,
  formatCountdown,
  formatRelativeEmailTime,
  isSameLocalDay,
  parseEventBounds,
  parseSender,
  startOfLocalDay,
} from './hubStudioUtils';
import { type MailComposeSeed, MailStudio } from './MailStudio';
import './hub.css';

export interface HubViewProps {
  readonly onOpenGlancePrompt: (prompt: string) => void;
  readonly onOpenScenarios: () => void;
  readonly onNavigateLogin: () => void;
}

type HubWorkspaceTab = 'command' | 'mail' | 'calendar' | 'workspace';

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

function sourceToneClass(source: HubCalendarEvent['source']): string {
  if (source === 'microsoft') return 'df-cal-tone--outlook';
  if (source === 'google') return 'df-cal-tone--google';
  return 'df-cal-tone--ics';
}

/**
 * DayFlow Application Hub (`/hub`) — Command Suite + Zero Mail & React Email Studio
 * + DayFlow Spatial Calendar Studio + Corp/Edu Collaborative Dock.
 */
export function HubView({
  onOpenGlancePrompt,
  onOpenScenarios,
  onNavigateLogin,
}: HubViewProps): JSX.Element {
  const { hasLiveSession, getAccessToken } = useAuth();
  const { state: boardState, toggleBookmark, setHubSignals } = useBoard();
  const { state: scenarioState } = useScenarios();

  const [hubTab, setHubTab] = useState<HubWorkspaceTab>('command');
  const [mailFolder, setMailFolder] = useState<HubMailFolder>('inbox');
  const [focusedEmailId, setFocusedEmailId] = useState<string | null>(null);
  const [composeSeed, setComposeSeed] = useState<MailComposeSeed | null>(null);
  const [focusedEventId, setFocusedEventId] = useState<string | null>(null);
  const [commandSelectedDay, setCommandSelectedDay] = useState<Date>(() =>
    startOfLocalDay(new Date()),
  );

  const [googleStatus, setGoogleStatus] = useState<GoogleHubStatus>(EMPTY_GOOGLE_HUB_STATUS);
  const [microsoftStatus, setMicrosoftStatus] = useState<MicrosoftHubStatus>(
    EMPTY_MICROSOFT_HUB_STATUS,
  );
  const [imapStatus, setImapStatus] = useState<ImapHubStatus>(EMPTY_IMAP_HUB_STATUS);
  const [canvasStatus, setCanvasStatus] = useState<CanvasHubStatus>(EMPTY_CANVAS_HUB_STATUS);
  const [slackStatus, setSlackStatus] = useState<SlackHubStatus>(EMPTY_SLACK_HUB_STATUS);
  const [githubStatus, setGithubStatus] = useState<GithubHubStatus>(EMPTY_GITHUB_HUB_STATUS);
  const [gmailEmails, setGmailEmails] = useState<readonly HubEmailItem[]>([]);
  const [outlookEmails, setOutlookEmails] = useState<readonly HubEmailItem[]>([]);
  const [imapEmails, setImapEmails] = useState<readonly HubEmailItem[]>([]);
  const [gmailUnread, setGmailUnread] = useState(0);
  const [outlookUnread, setOutlookUnread] = useState(0);
  const [imapUnread, setImapUnread] = useState(0);
  const [imapUnreadByAccount, setImapUnreadByAccount] = useState<Record<string, number>>({});
  const [mailFilter, setMailFilter] = useState<'all' | 'gmail' | 'outlook' | 'imap'>('all');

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
    ? 'DayFlow Hub'
    : activeScenarios.length === 1 && activeScenarios[0] === 'work'
      ? 'Work Suite Hub'
      : activeScenarios.length === 1 && activeScenarios[0] === 'school'
        ? 'School Suite Hub'
        : 'Personal Hub';

  const refreshHub = useCallback(async (): Promise<void> => {
    setLoading(true);
    const token = hasLiveSession ? getAccessToken() : null;
    const [gStatus, mStatus, iStatus, cStatus, sStatus, ghStatus] = await Promise.all([
      fetchGoogleHubStatus(token),
      fetchMicrosoftHubStatus(token),
      fetchImapHubStatus(token),
      fetchCanvasHubStatus(token),
      fetchSlackHubStatus(token),
      fetchGithubHubStatus(token),
    ]);
    setGoogleStatus(gStatus);
    setMicrosoftStatus(mStatus);
    setImapStatus(iStatus);
    setCanvasStatus(cStatus);
    setSlackStatus(sStatus);
    setGithubStatus(ghStatus);

    const now = new Date();
    const calTimeMin = new Date(now.getTime() - 10 * 86_400_000).toISOString();
    const calTimeMax = new Date(now.getTime() + 45 * 86_400_000).toISOString();

    const tasks: Promise<void>[] = [];
    if (gStatus.connected && gStatus.gmail) {
      tasks.push(
        fetchGoogleGmailSummary(token, { folder: mailFolder, max: 24 }).then((g) => {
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
        fetchMicrosoftMailSummary(token, { folder: mailFolder, max: 24 }).then((m) => {
          setOutlookUnread(m.unreadEstimate);
          setOutlookEmails(m.messages);
        }),
      );
    } else {
      setOutlookUnread(0);
      setOutlookEmails([]);
    }

    if (iStatus.connected && iStatus.accounts.length > 0) {
      tasks.push(
        fetchImapMailSummary(token, { folder: mailFolder, max: 16 }).then((im) => {
          setImapUnread(im.unreadEstimate);
          setImapUnreadByAccount(im.unreadByAccount);
          setImapEmails(im.messages);
        }),
      );
    } else {
      setImapUnread(0);
      setImapUnreadByAccount({});
      setImapEmails([]);
    }

    if (gStatus.connected && gStatus.calendar) {
      tasks.push(
        fetchGoogleCalendarEvents(token, { timeMin: calTimeMin, timeMax: calTimeMax }).then(
          setGoogleEvents,
        ),
      );
    } else {
      setGoogleEvents([]);
    }

    if (mStatus.connected && mStatus.calendar) {
      tasks.push(
        fetchMicrosoftCalendarEvents(token, { timeMin: calTimeMin, timeMax: calTimeMax }).then(
          setMicrosoftEvents,
        ),
      );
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
  }, [activeScenarios, getAccessToken, hasLiveSession, icsSubscriptions, mailFolder]);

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
    const combined = [...gmailEmails, ...outlookEmails, ...imapEmails];
    combined.sort((a, b) => {
      const ta = Date.parse(a.date);
      const tb = Date.parse(b.date);
      if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
      return b.date.localeCompare(a.date);
    });
    return combined;
  }, [gmailEmails, outlookEmails, imapEmails]);

  const filteredEmails = useMemo(
    () => (mailFilter === 'all' ? allEmails : allEmails.filter((m) => m.source === mailFilter)),
    [allEmails, mailFilter],
  );

  const hasAnyMailConnected =
    (googleStatus.connected && googleStatus.gmail) ||
    (microsoftStatus.connected && microsoftStatus.mail) ||
    imapStatus.accounts.length > 0;
  const connectedMailProviderCount =
    Number(googleStatus.connected && googleStatus.gmail) +
    Number(microsoftStatus.connected && microsoftStatus.mail) +
    Number(imapStatus.accounts.length > 0);
  const unreadCount = gmailUnread + outlookUnread + imapUnread;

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

  const upcomingStripDays = useMemo(() => {
    const base = startOfLocalDay(new Date());
    return Array.from({ length: 7 }, (_, i) => addLocalDays(base, i));
  }, []);

  const commandDayEvents = useMemo(() => {
    const matching = allCalendarEvents.filter((ev) => {
      const b = parseEventBounds(ev);
      return b ? isSameLocalDay(b.startDate, commandSelectedDay) : false;
    });
    if (matching.length > 0) return matching;
    const today = startOfLocalDay(new Date());
    if (isSameLocalDay(commandSelectedDay, today)) {
      const nowMs = Date.now();
      return allCalendarEvents
        .filter((ev) => {
          const endMs = Date.parse(ev.end || ev.start);
          return Number.isFinite(endMs) && endMs >= nowMs - 5 * 60_000;
        })
        .slice(0, 8);
    }
    return [];
  }, [allCalendarEvents, commandSelectedDay]);

  const todayEventCount = useMemo(() => {
    const today = startOfLocalDay(new Date());
    return allCalendarEvents.filter((ev) => {
      const b = parseEventBounds(ev);
      return b ? isSameLocalDay(b.startDate, today) : false;
    }).length;
  }, [allCalendarEvents]);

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

  const handleSaveEmailBookmark = useCallback(
    (msg: HubEmailItem): void => {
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
      });
    },
    [toggleBookmark],
  );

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
            addMeet: true,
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

  const openMailStudioWithMessage = (msg: HubEmailItem): void => {
    const key =
      msg.source === 'imap' ? `imap:${msg.accountId ?? ''}:${msg.id}` : `${msg.source}:${msg.id}`;
    setFocusedEmailId(key);
    setHubTab('mail');
  };

  const openComposeStudio = (seed?: Omit<MailComposeSeed, 'key'>): void => {
    setComposeSeed({ ...(seed ?? {}), key: Date.now() });
    setHubTab('mail');
  };

  const openCalendarStudioWithEvent = (evId?: string): void => {
    setFocusedEventId(evId ?? null);
    setHubTab('calendar');
  };

  const renderMessagingAndCollab = (): JSX.Element => (
    <div className="df-hub-grid">
      {/* Pillar 3: Messaging & Video Meetings */}
      <article className="df-bento-card df-hub-pillar" aria-label="Messaging and video">
        <div className="df-bento-card__head">
          <h2 className="df-bento-title">Messaging &amp; video</h2>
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
              Microsoft Teams live chat triage requires organization IT consent for Chat.Read. Teams
              meeting join links and quick launch below still work immediately.
            </p>
          </div>
        ) : null}
        {slackStatus.connected && !slackAvailable ? (
          <div className="df-hub-item">
            <p className="df-hub-item__snippet">
              Your Slack workspace restricts message search scopes. Use the quick-jump tile below to
              open Slack directly.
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
          <h2 className="df-bento-title">Collab &amp; LMS tools</h2>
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
            {assignments.length === 0 && githubItems.length === 0 && allDriveFiles.length === 0 ? (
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
                <h3 className="df-hub-dock-label">Custom Org &amp; Campus Portals</h3>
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
  );

  return (
    <section className="df-hub" aria-label="DayFlow Application Hub">
      {/* Unified Liquid Glass Command Bar */}
      <header className="df-hub-header">
        <div className="df-hub-header__lead">
          <div className="df-hub-header__title-row">
            <h1 className="df-hub-header__title">{suiteTitle}</h1>
            <fieldset className="df-hub-mode-bar" aria-label="Hub workspace surface">
              <button
                type="button"
                className={
                  hubTab === 'command'
                    ? 'df-hub-mode-btn df-hub-mode-btn--active'
                    : 'df-hub-mode-btn'
                }
                aria-pressed={hubTab === 'command'}
                onClick={() => setHubTab('command')}
              >
                <Icon name="layers" size={14} />
                <span>Command</span>
              </button>
              <button
                type="button"
                className={
                  hubTab === 'mail' ? 'df-hub-mode-btn df-hub-mode-btn--active' : 'df-hub-mode-btn'
                }
                aria-pressed={hubTab === 'mail'}
                onClick={() => setHubTab('mail')}
              >
                <Icon name="mail" size={14} />
                <span>Mail</span>
                {unreadCount > 0 ? (
                  <span className="df-hub-mode-badge df-ws-tabular">{unreadCount}</span>
                ) : null}
              </button>
              <button
                type="button"
                className={
                  hubTab === 'calendar'
                    ? 'df-hub-mode-btn df-hub-mode-btn--active'
                    : 'df-hub-mode-btn'
                }
                aria-pressed={hubTab === 'calendar'}
                onClick={() => setHubTab('calendar')}
              >
                <Icon name="calendar-days" size={14} />
                <span>Calendar</span>
                {todayEventCount > 0 ? (
                  <span className="df-hub-mode-badge df-ws-tabular">{todayEventCount}</span>
                ) : null}
              </button>
              <button
                type="button"
                className={
                  hubTab === 'workspace'
                    ? 'df-hub-mode-btn df-hub-mode-btn--active'
                    : 'df-hub-mode-btn'
                }
                aria-pressed={hubTab === 'workspace'}
                onClick={() => setHubTab('workspace')}
              >
                <Icon name="compass" size={14} />
                <span>Workspace</span>
              </button>
            </fieldset>
          </div>
          <p className="df-hub-header__sub">
            Zero-clutter unified Gmail &amp; Outlook mail, spatial calendar, and workspace tools —
            scoped to{' '}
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
          <button
            type="button"
            className="df-bento-pill-btn"
            onClick={() => openConnections('imap')}
          >
            <span
              className={
                imapStatus.accounts.length > 0
                  ? 'df-hub-status-dot df-hub-status-dot--live'
                  : 'df-hub-status-dot'
              }
              aria-hidden="true"
            />
            <span>
              {imapStatus.accounts.length === 1
                ? `${imapStatus.accounts[0]?.label} · ${imapStatus.accounts[0]?.email}`
                : imapStatus.accounts.length > 1
                  ? `IMAP · ${imapStatus.accounts.length} accounts`
                  : 'IMAP / SMTP · Connect'}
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
            className="df-bento-pill-btn"
            disabled={loading}
            onClick={() => void refreshHub()}
          >
            <Icon name="refresh-cw" size={14} />
            <span>{loading ? 'Syncing…' : 'Sync'}</span>
          </button>
          <button type="button" className="df-bento-cta" onClick={() => openConnections()}>
            <Icon name="sliders-horizontal" size={14} />
            <span>Connections</span>
          </button>
        </div>
      </header>

      {/* FULL-BLEED MAIL STUDIO (Mail-0/Zero + React Email) */}
      {hubTab === 'mail' ? (
        <MailStudio
          emails={allEmails}
          calendarEvents={allCalendarEvents}
          googleStatus={googleStatus}
          microsoftStatus={microsoftStatus}
          imapStatus={imapStatus}
          gmailUnread={gmailUnread}
          outlookUnread={outlookUnread}
          imapUnreadByAccount={imapUnreadByAccount}
          activeFolder={mailFolder}
          onChangeFolder={setMailFolder}
          loading={loading}
          masked={masked}
          accessToken={hasLiveSession ? getAccessToken() : null}
          initialSelectedId={focusedEmailId}
          composeSeed={composeSeed}
          onRefresh={() => void refreshHub()}
          onSaveBookmark={handleSaveEmailBookmark}
          onOpenGlancePrompt={onOpenGlancePrompt}
          onOpenConnections={(sec) => openConnections(sec)}
        />
      ) : null}

      {/* FULL-BLEED SPATIAL CALENDAR STUDIO (dayflow-js/calendar inspired) */}
      {hubTab === 'calendar' ? (
        <CalendarStudio
          events={allCalendarEvents}
          googleStatus={googleStatus}
          microsoftStatus={microsoftStatus}
          icsSubscriptions={icsSubscriptions}
          masked={masked}
          accessToken={hasLiveSession ? getAccessToken() : null}
          initialSelectedEventId={focusedEventId}
          onRefresh={() => void refreshHub()}
          onOpenConnections={(sec) => openConnections(sec)}
          onEmailAttendees={(payload) => {
            openComposeStudio({
              to: payload.to,
              subject: payload.subject,
              heading: payload.heading,
              body: payload.body,
              template: 'meeting-followup',
            });
          }}
          onOpenGlancePrompt={onOpenGlancePrompt}
        />
      ) : null}

      {/* FOCUSED WORKSPACE & LMS DOCK */}
      {hubTab === 'workspace' ? renderMessagingAndCollab() : null}

      {/* COMMAND OVERVIEW (Executive Bento combining Zero Mail + Spatial Calendar + Workspace) */}
      {hubTab === 'command' ? (
        <>
          {/* Live Pulse Hero Bar */}
          <section className="df-hub-pulse" aria-label="Live day pulse">
            <div className="df-hub-pulse__upnext">
              <span className="df-hub-pulse__eyebrow">
                <span
                  className={
                    upNext ? 'df-hub-status-dot df-hub-status-dot--live' : 'df-hub-status-dot'
                  }
                />
                {upNext ? formatCountdown(upNext.start, upNext.end) : 'Schedule clear'}
              </span>
              <strong className="df-hub-pulse__title">
                {upNext
                  ? masked
                    ? '••••'
                    : upNext.title
                  : 'No immediate meetings — deep focus window open'}
              </strong>
              {upNext ? (
                <span className="df-hub-item__meta">
                  {formatEventTime(upNext.start, upNext.allDay)}
                  {upNext.location ? ` · ${masked ? '••••' : upNext.location}` : ''}
                </span>
              ) : null}
            </div>

            <div className="df-hub-pulse__stats">
              <button type="button" className="df-hub-stat-tile" onClick={() => setHubTab('mail')}>
                <span className="df-hub-item__meta">Unread mail</span>
                <strong className="df-ws-tabular">{unreadCount}</strong>
              </button>
              <button
                type="button"
                className="df-hub-stat-tile"
                onClick={() => setHubTab('calendar')}
              >
                <span className="df-hub-item__meta">Today&apos;s events</span>
                <strong className="df-ws-tabular">{todayEventCount}</strong>
              </button>
              <button
                type="button"
                className="df-hub-stat-tile"
                onClick={() => setHubTab('workspace')}
              >
                <span className="df-hub-item__meta">Tasks &amp; docs</span>
                <strong className="df-ws-tabular">
                  {assignments.length + githubItems.length + allDriveFiles.length}
                </strong>
              </button>
            </div>

            <div className="df-hub-pulse__actions">
              {upNext?.meetingUrl ? (
                <a
                  className="df-bento-cta"
                  href={upNext.meetingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="video" size={14} />
                  <span>Join meeting</span>
                </a>
              ) : null}
              <button
                type="button"
                className="df-bento-pill-btn"
                onClick={() => openComposeStudio()}
              >
                <Icon name="send" size={13} />
                <span>Compose</span>
              </button>
              <button
                type="button"
                className="df-bento-pill-btn"
                onClick={() => setHubTab('calendar')}
              >
                <Icon name="calendar-days" size={13} />
                <span>Full Calendar</span>
              </button>
            </div>
          </section>

          <div className="df-hub-grid">
            {/* Pillar 1: Zero-style Unified Mail Triage */}
            <article className="df-bento-card df-hub-pillar" aria-label="Email and triage">
              <div className="df-bento-card__head">
                <div className="df-bento-title-group">
                  <h2 className="df-bento-title">Unified Inbox</h2>
                  {unreadCount > 0 ? (
                    <span className="df-ws-badge df-ws-tabular">{unreadCount} unread</span>
                  ) : null}
                </div>
                <div className="df-bento-head-actions">
                  <button
                    type="button"
                    className="df-bento-pill-btn"
                    onClick={() => openComposeStudio()}
                  >
                    <Icon name="send" size={13} />
                    <span>Compose</span>
                  </button>
                  <button type="button" className="df-bento-cta" onClick={() => setHubTab('mail')}>
                    <Icon name="maximize-2" size={13} />
                    <span>Mail Studio</span>
                  </button>
                </div>
              </div>

              {connectedMailProviderCount > 1 ? (
                <fieldset className="df-hub-tabs" aria-label="Filter mailbox provider">
                  <button
                    type="button"
                    className="df-cat-chip"
                    aria-pressed={mailFilter === 'all'}
                    onClick={() => setMailFilter('all')}
                  >
                    All mail
                  </button>
                  {googleStatus.connected && googleStatus.gmail ? (
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={mailFilter === 'gmail'}
                      onClick={() => setMailFilter('gmail')}
                    >
                      Gmail
                    </button>
                  ) : null}
                  {microsoftStatus.connected && microsoftStatus.mail ? (
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={mailFilter === 'outlook'}
                      onClick={() => setMailFilter('outlook')}
                    >
                      Outlook
                    </button>
                  ) : null}
                  {imapStatus.accounts.length > 0 ? (
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={mailFilter === 'imap'}
                      onClick={() => setMailFilter('imap')}
                    >
                      IMAP ({imapStatus.accounts.length})
                    </button>
                  ) : null}
                </fieldset>
              ) : null}

              {hasAnyMailConnected ? (
                filteredEmails.length > 0 ? (
                  <div className="df-hub-list">
                    {filteredEmails.slice(0, 12).map((msg) => {
                      const sender = parseSender(msg.from);
                      const bucket = classifyEmail(msg);
                      return (
                        <div
                          key={`${msg.source}-${msg.accountId ?? ''}-${msg.id}`}
                          className={
                            msg.unread
                              ? 'df-hub-mail-card df-hub-mail-card--unread'
                              : 'df-hub-mail-card'
                          }
                        >
                          <button
                            type="button"
                            className="df-hub-mail-card__hit"
                            onClick={() => openMailStudioWithMessage(msg)}
                          >
                            <span
                              className={`df-mail-avatar df-mail-avatar--slot-${sender.colorSlot}`}
                              aria-hidden="true"
                            >
                              {masked ? '••' : sender.initials}
                            </span>
                            <div className="df-hub-mail-card__body">
                              <div className="df-hub-item__top">
                                <span className="df-mail-row__sender">
                                  {msg.unread ? (
                                    <i className="df-mail-unread-dot" aria-hidden="true" />
                                  ) : null}
                                  {masked ? '••••' : sender.name}
                                </span>
                                <span className="df-hub-item__meta">
                                  {formatRelativeEmailTime(msg.date)}
                                </span>
                              </div>
                              <strong className="df-hub-mail-card__subject">
                                {masked ? '••••' : msg.subject}
                              </strong>
                              <p className="df-hub-mail-card__snippet">
                                {masked ? 'Masked by Privacy Curtain' : msg.snippet}
                              </p>
                              <div className="df-mail-row__badges">
                                <span className="df-mini-tag">
                                  {msg.source === 'outlook'
                                    ? 'Outlook'
                                    : msg.source === 'imap'
                                      ? (msg.accountLabel ?? 'IMAP')
                                      : 'Gmail'}
                                </span>
                                <span className="df-mini-tag">{bucket}</span>
                              </div>
                            </div>
                          </button>
                          <div className="df-hub-item__actions">
                            <button
                              type="button"
                              className="df-bento-pill-btn df-bento-pill-btn--compact"
                              onClick={() => openMailStudioWithMessage(msg)}
                            >
                              Read
                            </button>
                            <button
                              type="button"
                              className="df-bento-pill-btn df-bento-pill-btn--compact"
                              onClick={() =>
                                openComposeStudio({
                                  to: sender.email || msg.from,
                                  subject: /^re:/i.test(msg.subject)
                                    ? msg.subject
                                    : `Re: ${msg.subject}`,
                                  provider: msg.source,
                                  ...(msg.accountId ? { imapAccountId: msg.accountId } : {}),
                                  ...(msg.messageIdHeader
                                    ? { inReplyTo: msg.messageIdHeader }
                                    : {}),
                                  template: 'crisp-reply',
                                  heading: '',
                                  body: `Hi ${sender.name.split(' ')[0] ?? 'there'},\n\n`,
                                })
                              }
                            >
                              Reply
                            </button>
                            <button
                              type="button"
                              className="df-bento-pill-btn df-bento-pill-btn--compact"
                              onClick={() => handleSaveEmailBookmark(msg)}
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              className="df-bento-pill-btn df-bento-pill-btn--compact"
                              onClick={() =>
                                onOpenGlancePrompt(
                                  `Draft a concise, polite reply to "${msg.subject}" from ${msg.from}.`,
                                )
                              }
                            >
                              Glance AI
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="df-bento-muted">
                    Inbox zero — no messages in your connected mailbox.
                  </p>
                )
              ) : (
                <div className="df-hub-item">
                  <p className="df-hub-item__snippet">
                    Connect Google Workspace or Microsoft 365 to experience keyboard-first unified
                    triage and React-Email previews without storing mail bodies on any server.
                  </p>
                  <div className="df-hub-item__actions">
                    <button
                      type="button"
                      className="df-bento-cta"
                      onClick={() => openConnections('google')}
                    >
                      Connect Gmail / Outlook
                    </button>
                    <button
                      type="button"
                      className="df-bento-pill-btn"
                      onClick={() => openConnections('imap')}
                    >
                      Apple Mail / Hostinger / IMAP
                    </button>
                  </div>
                </div>
              )}
            </article>

            {/* Pillar 2: Spatial Calendar Preview + 7-Day Strip */}
            <article className="df-bento-card df-hub-pillar" aria-label="Calendar and schedule">
              <div className="df-bento-card__head">
                <div className="df-bento-title-group">
                  <h2 className="df-bento-title">Spatial Calendar</h2>
                  <span className="df-ws-badge df-ws-tabular">
                    {allCalendarEvents.length} events
                  </span>
                </div>
                <div className="df-bento-head-actions">
                  {canCreateCalendarEvent ? (
                    <button
                      type="button"
                      className="df-bento-pill-btn"
                      onClick={() => setNewEventOpen((p) => !p)}
                    >
                      <Icon name="plus" size={13} />
                      <span>Quick add</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="df-bento-cta"
                    onClick={() => openCalendarStudioWithEvent()}
                  >
                    <Icon name="maximize-2" size={13} />
                    <span>Calendar Studio</span>
                  </button>
                </div>
              </div>

              {/* Interactive 7-Day Mini Strip */}
              <div className="df-hub-week-strip" role="tablist" aria-label="Next 7 days">
                {upcomingStripDays.map((day) => {
                  const isSelected = isSameLocalDay(day, commandSelectedDay);
                  const count = allCalendarEvents.filter((ev) => {
                    const b = parseEventBounds(ev);
                    return b ? isSameLocalDay(b.startDate, day) : false;
                  }).length;
                  return (
                    <button
                      key={day.toISOString()}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      className={
                        isSelected ? 'df-hub-day-pill df-hub-day-pill--active' : 'df-hub-day-pill'
                      }
                      onClick={() => setCommandSelectedDay(day)}
                    >
                      <small>{day.toLocaleDateString('en-US', { weekday: 'short' })}</small>
                      <strong>{day.getDate()}</strong>
                      <span className="df-hub-day-pill__dots" aria-hidden="true">
                        {count > 0 ? <i className="df-cal-mini__dot" /> : null}
                      </span>
                    </button>
                  );
                })}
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
                        Google + Meet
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

              {commandDayEvents.length > 0 ? (
                <div className="df-hub-list">
                  {commandDayEvents.map((ev) => (
                    <div
                      key={`${ev.source}-${ev.id}-${ev.start}`}
                      className={`df-hub-cal-row ${sourceToneClass(ev.source)}`}
                    >
                      <button
                        type="button"
                        className="df-hub-cal-row__main"
                        onClick={() => openCalendarStudioWithEvent(ev.id)}
                      >
                        <div className="df-hub-item__top">
                          <strong>{masked ? '••••' : ev.title}</strong>
                          <span className="df-ws-badge">{formatCalendarSource(ev)}</span>
                        </div>
                        <span className="df-hub-item__meta">
                          {formatEventTime(ev.start, ev.allDay)}
                          {ev.location ? ` · ${masked ? '••••' : ev.location}` : ''}
                        </span>
                      </button>
                      {ev.meetingUrl ? (
                        <a
                          className="df-bento-pill-btn df-bento-pill-btn--compact"
                          href={ev.meetingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <Icon name="video" size={12} />
                          <span>Join</span>
                        </a>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="df-hub-item">
                  <p className="df-hub-item__snippet">
                    {allCalendarEvents.length > 0
                      ? 'Clear schedule on this day — click Calendar Studio to browse Month, Week, or Day views.'
                      : 'Connect Google Calendar, Outlook Calendar, or paste any Canvas/Blackboard ICS URL to unlock drag-and-drop Month, Week, Day, and Agenda views.'}
                  </p>
                  <div className="df-hub-item__actions">
                    {allCalendarEvents.length > 0 ? (
                      <button
                        type="button"
                        className="df-bento-cta"
                        onClick={() => openCalendarStudioWithEvent()}
                      >
                        Open Calendar Studio
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="df-bento-cta"
                          onClick={() => openConnections('google')}
                        >
                          Connect Google / Outlook
                        </button>
                        <button
                          type="button"
                          className="df-bento-pill-btn"
                          onClick={() => openConnections('ics')}
                        >
                          Add ICS calendar
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </article>
          </div>

          {renderMessagingAndCollab()}
        </>
      ) : null}

      <ConnectionsDialog
        open={connectionsOpen}
        onClose={() => {
          setConnectionsOpen(false);
          setConnectionsFocus(null);
        }}
        initialFocus={connectionsFocus}
        googleStatus={googleStatus}
        microsoftStatus={microsoftStatus}
        imapStatus={imapStatus}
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
