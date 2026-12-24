import { type FormEvent, type JSX, useEffect, useMemo, useRef, useState } from 'react';
import type { TaskRecord } from '../../content-host/task-types';
import type { ScenarioId } from '../scenarios/scenariosStore';
import type { TaskActions } from '../tasks/taskActions';
import { SNOOZES } from '../tasks/taskModel';
import { Icon } from '../ui/Icon';
import { resolveServiceLogoId, ServiceLogo } from '../ui/ServiceLogo';
import { showToast } from '../ui/Toast';
import type { ConnectionProviderSection } from './ConnectionsDialog';
import {
  type CanvasHubStatus,
  createGoogleCalendarEvent,
  createMicrosoftCalendarEvent,
  formatEventTime,
  type GithubHubStatus,
  type GoogleHubStatus,
  type HubAssignment,
  type HubCalendarEvent,
  type HubEmailItem,
  type HubGithubItem,
  type HubSlackMention,
  type HubTeamsChat,
  type IcsSubscription,
  type ImapHubStatus,
  type MicrosoftHubStatus,
  type SlackHubStatus,
} from './hubApi';
import {
  buildCommandQueue,
  buildTodayAgenda,
  type CommandQueueFilter,
  type CommandQueueItem,
  type CommandQueueResult,
  type HubHiddenMap,
} from './hubCommandModel';
import { filterHubShortcuts } from './hubData';
import {
  addLocalDays,
  isSameLocalDay,
  parseSender,
  startOfLocalDay,
  toLocalDateTimeInputValue,
} from './hubStudioUtils';
import type { MailComposeSeed } from './MailStudio';

export interface HubCommandDeckProps {
  readonly activeScenarios: readonly ScenarioId[];
  readonly emails: readonly HubEmailItem[];
  readonly calendarEvents: readonly HubCalendarEvent[];
  readonly assignments: readonly HubAssignment[];
  readonly githubItems: readonly HubGithubItem[];
  readonly slackMentions: readonly HubSlackMention[];
  readonly teamsChats: readonly HubTeamsChat[];
  readonly tasks: readonly TaskRecord[];
  readonly taskActions: TaskActions;
  readonly onOpenTask: (id: string) => void;
  readonly googleStatus: GoogleHubStatus;
  readonly microsoftStatus: MicrosoftHubStatus;
  readonly imapStatus: ImapHubStatus;
  readonly icsSubscriptions: readonly IcsSubscription[];
  readonly canvasStatus: CanvasHubStatus;
  readonly slackStatus: SlackHubStatus;
  readonly githubStatus: GithubHubStatus;
  readonly hiddenMap: HubHiddenMap;
  readonly archivedEmailIds: ReadonlySet<string>;
  readonly syncIssues: readonly string[];
  readonly masked: boolean;
  readonly accessToken: string | null;
  readonly onArchiveEmail: (msg: HubEmailItem) => void;
  readonly onHideItem: (id: string, fingerprint: string, label: string) => void;
  readonly onUnhideItem: (id: string) => void;
  readonly onClearAllHidden: () => void;
  readonly onSaveEmailBookmark: (msg: HubEmailItem) => void;
  readonly onOpenMailStudio: (msg?: HubEmailItem) => void;
  readonly onOpenCompose: (seed?: Omit<MailComposeSeed, 'key'>) => void;
  readonly onOpenCalendarStudio: (eventId?: string) => void;
  readonly onOpenWorkspace: () => void;
  readonly onOpenConnections: (section?: ConnectionProviderSection) => void;
  readonly onOpenGlancePrompt: (prompt: string) => void;
  readonly onRefresh: () => void;
}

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

function formatAgendaDayHeading(day: Date, today: Date): { primary: string; secondary: string } {
  const tomorrow = addLocalDays(today, 1);
  const yesterday = addLocalDays(today, -1);
  const fullDate = day.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  if (isSameLocalDay(day, today)) return { primary: 'Today', secondary: fullDate };
  if (isSameLocalDay(day, tomorrow)) return { primary: 'Tomorrow', secondary: fullDate };
  if (isSameLocalDay(day, yesterday)) return { primary: 'Yesterday', secondary: fullDate };
  return {
    primary: day.toLocaleDateString('en-US', { weekday: 'long' }),
    secondary: day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
  };
}

/**
 * Reworked DayFlow Hub Command View:
 * - Guest / unconnected users see one calm, centered welcome panel instead of empty columns.
 * - Connected users get a 2-column viewport-filling cockpit:
 *   1. Salience-grouped cross-suite Action Queue with inline row preview (no relay body fetch)
 *      and distinct provider Archive vs. local Hide-until-tomorrow semantics + sync-freeze safety.
 *   2. Chronological Today Agenda with live "Now" marker, inline event detail expand, and honest
 *      open-gap rows ("No events on connected calendars") with explicit-target focus blocking.
 */
export function HubCommandDeck({
  activeScenarios,
  emails,
  calendarEvents,
  assignments,
  githubItems,
  slackMentions,
  teamsChats,
  tasks,
  taskActions,
  onOpenTask,
  googleStatus,
  microsoftStatus,
  imapStatus,
  icsSubscriptions,
  canvasStatus,
  slackStatus,
  githubStatus,
  hiddenMap,
  archivedEmailIds,
  syncIssues,
  masked,
  accessToken,
  onArchiveEmail,
  onHideItem,
  onUnhideItem,
  onClearAllHidden,
  onSaveEmailBookmark,
  onOpenMailStudio,
  onOpenCompose,
  onOpenCalendarStudio,
  onOpenWorkspace,
  onOpenConnections,
  onOpenGlancePrompt,
  onRefresh,
}: HubCommandDeckProps): JSX.Element {
  const [filter, setFilter] = useState<CommandQueueFilter>('all');
  const [showHidden, setShowHidden] = useState(false);
  const [expandedQueueId, setExpandedQueueId] = useState<string | null>(null);
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<Date>(() => startOfLocalDay(new Date()));
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // Inline quick-block / quick-add form in Today Agenda
  const [blockOpen, setBlockOpen] = useState(false);
  const [blockTitle, setBlockTitle] = useState('Focus block');
  const [blockStart, setBlockStart] = useState('');
  const [blockEnd, setBlockEnd] = useState('');
  const [blockAddVideo, setBlockAddVideo] = useState(false);
  const [blockProvider, setBlockProvider] = useState<'google' | 'microsoft'>('google');
  const [blockBusy, setBlockBusy] = useState(false);

  // Refresh the "Now" marker once per minute so the agenda stays honest over long sessions.
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const hasAnyMail =
    (googleStatus.connected && googleStatus.gmail) ||
    (microsoftStatus.connected && microsoftStatus.mail) ||
    imapStatus.accounts.length > 0;
  const canWriteGoogleCal = googleStatus.connected && googleStatus.calendar;
  const canWriteMsCal = microsoftStatus.connected && microsoftStatus.calendar;
  const canWriteCalendar = canWriteGoogleCal || canWriteMsCal;
  const hasAnyCalendar = canWriteCalendar || icsSubscriptions.length > 0;
  const hasAnyCollab =
    canvasStatus.connected ||
    slackStatus.connected ||
    githubStatus.connected ||
    (googleStatus.connected && googleStatus.classroom) ||
    (microsoftStatus.connected && microsoftStatus.teams);
  const hasAnyConnectedSuite = hasAnyMail || hasAnyCalendar || hasAnyCollab;

  const effectiveBlockProvider: 'google' | 'microsoft' =
    canWriteGoogleCal && canWriteMsCal ? blockProvider : canWriteMsCal ? 'microsoft' : 'google';

  const liveQueue = useMemo(
    () =>
      buildCommandQueue({
        emails,
        assignments,
        githubItems,
        slackMentions,
        teamsChats,
        tasks,
        hiddenMap,
        showHidden,
        archivedEmailIds,
        filter,
        nowMs: nowTick,
      }),
    [
      archivedEmailIds,
      assignments,
      emails,
      filter,
      githubItems,
      hiddenMap,
      nowTick,
      showHidden,
      slackMentions,
      tasks,
      teamsChats,
    ],
  );

  // Freeze visible queue order while the user has a row expanded so a background sync cannot
  // shift items under their cursor and cause them to archive/hide the wrong row.
  const [frozenQueue, setFrozenQueue] = useState<CommandQueueResult | null>(null);
  const prevFilterKeyRef = useRef(`${filter}:${showHidden}`);
  const prevMutatedCountRef = useRef(archivedEmailIds.size + Object.keys(hiddenMap).length);

  useEffect(() => {
    const filterKey = `${filter}:${showHidden}`;
    const mutationCount = archivedEmailIds.size + Object.keys(hiddenMap).length;
    const userInitiatedChange =
      filterKey !== prevFilterKeyRef.current || mutationCount !== prevMutatedCountRef.current;
    prevFilterKeyRef.current = filterKey;
    prevMutatedCountRef.current = mutationCount;

    if (!expandedQueueId || userInitiatedChange) {
      setFrozenQueue(null);
    }
  }, [archivedEmailIds.size, expandedQueueId, filter, hiddenMap, showHidden]);

  const toggleExpandQueueItem = (id: string): void => {
    setExpandedQueueId((prev) => {
      if (prev === id) {
        setFrozenQueue(null);
        return null;
      }
      setFrozenQueue(liveQueue);
      return id;
    });
  };

  const collapseQueue = (): void => {
    setExpandedQueueId(null);
    setFrozenQueue(null);
  };

  const displayedQueue = expandedQueueId && frozenQueue ? frozenQueue : liveQueue;

  const pendingNewCount = useMemo(() => {
    if (!expandedQueueId || !frozenQueue) return 0;
    const shownIds = new Set(frozenQueue.groups.flatMap((g) => g.items.map((i) => i.id)));
    let added = 0;
    for (const g of liveQueue.groups) {
      for (const item of g.items) {
        if (!shownIds.has(item.id)) added += 1;
      }
    }
    return added;
  }, [expandedQueueId, frozenQueue, liveQueue]);

  const applyPendingQueueUpdate = (): void => {
    setFrozenQueue(expandedQueueId ? liveQueue : null);
  };

  const today = useMemo(() => startOfLocalDay(new Date(nowTick)), [nowTick]);
  const agenda = useMemo(
    () => buildTodayAgenda({ events: calendarEvents, tasks, selectedDay, nowMs: nowTick }),
    [calendarEvents, nowTick, selectedDay, tasks],
  );
  // Without a calendar an "open gap" would be a guess, so only the user's own tasks show.
  const agendaRows = hasAnyCalendar ? agenda.rows : agenda.rows.filter((r) => r.kind !== 'gap');
  const hasAgendaTask = agendaRows.some((r) => r.kind === 'task');
  const dayHeading = useMemo(
    () => formatAgendaDayHeading(selectedDay, today),
    [selectedDay, today],
  );

  const calendarCoverageLabel = useMemo(() => {
    const sources: string[] = [];
    if (canWriteGoogleCal) sources.push('Google');
    if (canWriteMsCal) sources.push('Outlook');
    if (icsSubscriptions.length > 0) {
      sources.push(
        icsSubscriptions.length === 1
          ? `${icsSubscriptions[0]?.label ?? 'ICS'} (read-only)`
          : `${icsSubscriptions.length} ICS feeds (read-only)`,
      );
    }
    return sources.join(' · ');
  }, [canWriteGoogleCal, canWriteMsCal, icsSubscriptions]);

  const openBlockFormForGap = (startMs: number, endMs: number): void => {
    const cappedEnd = Math.min(endMs, startMs + 60 * 60_000);
    setBlockTitle('Focus block');
    setBlockStart(toLocalDateTimeInputValue(new Date(startMs)));
    setBlockEnd(toLocalDateTimeInputValue(new Date(cappedEnd)));
    setBlockAddVideo(false);
    setBlockOpen(true);
  };

  const openQuickAddEvent = (): void => {
    const base = new Date(selectedDay);
    const now = new Date(nowTick);
    const nextHour = isSameLocalDay(base, now) ? Math.min(21, now.getHours() + 1) : 10;
    base.setHours(nextHour, 0, 0, 0);
    const end = new Date(base.getTime() + 45 * 60_000);
    setBlockTitle('');
    setBlockStart(toLocalDateTimeInputValue(base));
    setBlockEnd(toLocalDateTimeInputValue(end));
    setBlockAddVideo(true);
    setBlockOpen(true);
  };

  const handleScheduleBlock = async (ev: FormEvent): Promise<void> => {
    ev.preventDefault();
    const title = blockTitle.trim();
    const startDate = blockStart ? new Date(blockStart) : null;
    const endDate = blockEnd ? new Date(blockEnd) : null;
    if (
      !title ||
      !startDate ||
      !endDate ||
      !Number.isFinite(startDate.getTime()) ||
      !Number.isFinite(endDate.getTime()) ||
      endDate.getTime() <= startDate.getTime()
    ) {
      showToast('Enter a title and a valid start and end time');
      return;
    }
    setBlockBusy(true);
    const res =
      effectiveBlockProvider === 'microsoft'
        ? await createMicrosoftCalendarEvent(accessToken, {
            summary: title,
            start: startDate.toISOString(),
            end: endDate.toISOString(),
            isOnlineMeeting: blockAddVideo,
          })
        : await createGoogleCalendarEvent(accessToken, {
            summary: title,
            start: startDate.toISOString(),
            end: endDate.toISOString(),
            addMeet: blockAddVideo,
          });
    setBlockBusy(false);
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    setBlockOpen(false);
    const dest = effectiveBlockProvider === 'microsoft' ? 'Outlook Calendar' : 'Google Calendar';
    showToast(`Scheduled "${res.event.title}" on ${dest}`);
    onRefresh();
  };

  const welcomeShortcuts = useMemo(
    () => filterHubShortcuts(activeScenarios).slice(0, 6),
    [activeScenarios],
  );

  // Calm single welcome surface when nothing is connected and none of the user's tasks are due.
  if (!hasAnyConnectedSuite && liveQueue.counts.all === 0) {
    return (
      <div className="df-hub-welcome-wrap">
        <article className="df-bento-card df-hub-welcome" aria-label="Connect your Hub suites">
          <div className="df-hub-welcome__badge">
            <Icon name="shield-check" size={14} />
            <span>Zero server-side storage · Envelope-encrypted OAuth</span>
          </div>
          <h2 className="df-hub-welcome__title">Bring your day into one calm cockpit</h2>
          <p className="df-hub-welcome__copy">
            Connect mail, calendar, or coursework feeds to triage what needs you alongside an honest
            timeline of today&apos;s commitments and open gaps.
          </p>
          <div className="df-hub-welcome__actions">
            <button
              type="button"
              className="df-bento-cta"
              onClick={() => onOpenConnections('google')}
            >
              <span>Connect Mail &amp; Calendar</span>
              <span className="df-service-logo-pair" aria-hidden="true">
                <ServiceLogo id="google" size={14} />
                <ServiceLogo id="microsoft" size={14} />
              </span>
            </button>
            <button
              type="button"
              className="df-bento-pill-btn"
              onClick={() => onOpenConnections('imap')}
            >
              <span>Apple Mail / IMAP</span>
              <ServiceLogo id="icloud" size={15} />
            </button>
            <button
              type="button"
              className="df-bento-pill-btn"
              onClick={() => onOpenConnections('ics')}
            >
              <span>Add ICS Calendar (No sign-in)</span>
              <ServiceLogo id="ics" size={14} />
            </button>
            <button type="button" className="df-bento-pill-btn" onClick={onOpenWorkspace}>
              <Icon name="layout-grid" size={14} />
              <span>Browse Workspace Apps</span>
            </button>
          </div>
          {welcomeShortcuts.length > 0 ? (
            <div className="df-hub-welcome__dock">
              <span className="df-hub-item__meta">Quick launch</span>
              <div className="df-hub-welcome__links">
                {welcomeShortcuts.map((app) => (
                  <a
                    key={app.id}
                    href={app.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="df-bento-pill-btn df-bento-pill-btn--compact"
                  >
                    <span>{app.name}</span>
                    <ServiceLogo
                      id={resolveServiceLogoId({ id: app.id, name: app.name, url: app.url })}
                      size={14}
                    />
                  </a>
                ))}
              </div>
            </div>
          ) : null}
        </article>
      </div>
    );
  }

  const availableFilterCount =
    Number(displayedQueue.counts.mail > 0 || hasAnyMail) +
    Number(displayedQueue.counts.mentions > 0 || slackStatus.connected || microsoftStatus.teams) +
    Number(
      displayedQueue.counts.work > 0 ||
        canvasStatus.connected ||
        githubStatus.connected ||
        googleStatus.classroom,
    );

  const renderQueueRow = (item: CommandQueueItem): JSX.Element => {
    const isExpanded = expandedQueueId === item.id;
    const isLocallyHidden = Boolean(hiddenMap[item.id]);
    const displayTitle = masked ? '••••' : item.title;
    const displaySubtitle = masked ? '••••' : item.subtitle;
    const displayPreview = masked ? 'Masked by Privacy Curtain' : item.preview;

    let leading: JSX.Element;
    if (item.kind === 'email') {
      const sender = parseSender(item.email.from);
      leading = (
        <span
          className={`df-mail-avatar df-cmd-row__avatar df-mail-avatar--slot-${sender.colorSlot}`}
          aria-hidden="true"
        >
          {masked ? '••' : sender.initials}
        </span>
      );
    } else if (item.kind === 'github') {
      leading = (
        <span className="df-cmd-row__glyph df-cmd-row__glyph--gh" aria-hidden="true">
          <Icon name="code" size={14} />
        </span>
      );
    } else if (item.kind === 'task') {
      leading = (
        <span className="df-cmd-row__glyph df-cmd-row__glyph--edu" aria-hidden="true">
          <Icon name="circle-check" size={14} />
        </span>
      );
    } else if (item.kind === 'assignment') {
      leading = (
        <span className="df-cmd-row__glyph df-cmd-row__glyph--edu" aria-hidden="true">
          <Icon name="graduation-cap" size={14} />
        </span>
      );
    } else {
      leading = (
        <span className="df-cmd-row__glyph df-cmd-row__glyph--chat" aria-hidden="true">
          <Icon name="messages-square" size={14} />
        </span>
      );
    }

    const rowClasses = [
      'df-cmd-row',
      isExpanded ? 'df-cmd-row--expanded' : '',
      item.kind === 'email' && item.unread ? 'df-cmd-row--unread' : '',
      item.kind !== 'email' && item.urgent ? 'df-cmd-row--urgent' : '',
      isLocallyHidden ? 'df-cmd-row--hidden-item' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div key={item.id} className={rowClasses}>
        <button
          type="button"
          className="df-cmd-row__hit"
          aria-expanded={isExpanded}
          aria-label={masked ? `${item.sourceLabel} item` : `${item.sourceLabel}: ${item.title}`}
          onClick={() => toggleExpandQueueItem(item.id)}
        >
          {leading}
          <div className="df-cmd-row__main">
            <div className="df-cmd-row__top">
              <strong className="df-cmd-row__title">
                {item.kind === 'email' && item.unread ? (
                  <i className="df-mail-unread-dot" aria-hidden="true" />
                ) : null}
                <span>{displayTitle}</span>
              </strong>
              <span className="df-cmd-row__meta-right">
                <span className="df-mini-tag">{item.sourceLabel}</span>
                <span className="df-cmd-row__time df-ws-tabular">{item.timeLabel}</span>
              </span>
            </div>
            <div className="df-cmd-row__sub">
              <span className="df-cmd-row__who">{displaySubtitle}</span>
              {!isExpanded && displayPreview ? (
                <span className="df-cmd-row__snippet"> · {displayPreview}</span>
              ) : null}
            </div>
          </div>
        </button>

        {isExpanded ? (
          <div className="df-cmd-row__drawer">
            {displayPreview ? <p className="df-cmd-row__preview">{displayPreview}</p> : null}
            <div className="df-cmd-row__actions">
              {item.kind === 'email' ? (
                <>
                  <button
                    type="button"
                    className="df-bento-cta df-cmd-action-btn"
                    onClick={() => {
                      const sender = parseSender(item.email.from);
                      onOpenCompose({
                        to: sender.email || item.email.from,
                        subject: /^re:/i.test(item.email.subject)
                          ? item.email.subject
                          : `Re: ${item.email.subject}`,
                        provider: item.email.source,
                        ...(item.email.accountId ? { imapAccountId: item.email.accountId } : {}),
                        ...(item.email.messageIdHeader
                          ? { inReplyTo: item.email.messageIdHeader }
                          : {}),
                        template: 'crisp-reply',
                        heading: '',
                        body: `Hi ${sender.name.split(' ')[0] ?? 'there'},\n\n`,
                      });
                    }}
                  >
                    <Icon name="reply" size={13} />
                    <span>Reply</span>
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn df-bento-pill-btn--compact"
                    onClick={() => {
                      setExpandedQueueId(null);
                      setFrozenQueue(null);
                      onArchiveEmail(item.email);
                    }}
                  >
                    <Icon name="archive" size={13} />
                    <span>Archive</span>
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn df-bento-pill-btn--compact"
                    onClick={() => onOpenMailStudio(item.email)}
                  >
                    <Icon name="mail" size={13} />
                    <span>Open in Mail</span>
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn df-bento-pill-btn--compact"
                    onClick={() => onSaveEmailBookmark(item.email)}
                  >
                    <Icon name="bookmark" size={13} />
                    <span>Save</span>
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn df-bento-pill-btn--compact"
                    onClick={() =>
                      onOpenGlancePrompt(
                        `Draft a concise, polite reply to "${item.email.subject}" from ${item.email.from}.`,
                      )
                    }
                  >
                    <Icon name="sparkles" size={13} />
                    <span>Glance AI</span>
                  </button>
                </>
              ) : item.kind === 'task' ? (
                <>
                  <button
                    type="button"
                    className="df-bento-cta df-cmd-action-btn"
                    onClick={() => {
                      collapseQueue();
                      void taskActions.complete(item.task);
                    }}
                  >
                    <Icon name="check" size={13} />
                    <span>Complete</span>
                  </button>
                  {SNOOZES.slice(1).map(({ label, until }) => (
                    <button
                      key={label}
                      type="button"
                      className="df-bento-pill-btn df-bento-pill-btn--compact"
                      onClick={() => {
                        collapseQueue();
                        void taskActions.snooze(item.task, until(Date.now()));
                      }}
                    >
                      <Icon name="clock-3" size={13} />
                      <span>{label}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    className="df-bento-pill-btn df-bento-pill-btn--compact"
                    onClick={() => onOpenTask(item.task.id)}
                  >
                    <span>Open in Tasks</span>
                  </button>
                </>
              ) : (
                <>
                  {item.kind === 'github' ? (
                    <a
                      className="df-bento-cta df-cmd-action-btn"
                      href={item.github.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>
                        {item.github.kind === 'review' ? 'Review on GitHub' : 'Open on GitHub'}
                      </span>
                      <ServiceLogo id="github" size={14} />
                    </a>
                  ) : null}
                  {item.kind === 'assignment' && item.assignment.url ? (
                    <a
                      className="df-bento-cta df-cmd-action-btn"
                      href={item.assignment.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>Open assignment</span>
                      <ServiceLogo
                        id={item.assignment.source === 'canvas' ? 'canvas' : 'classroom'}
                        size={14}
                      />
                    </a>
                  ) : null}
                  {item.kind === 'slack' ? (
                    <a
                      className="df-bento-cta df-cmd-action-btn"
                      href={item.slack.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>Open in Slack</span>
                      <ServiceLogo id="slack" size={14} />
                    </a>
                  ) : null}
                  {item.kind === 'teams' ? (
                    <a
                      className="df-bento-cta df-cmd-action-btn"
                      href={item.teams.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>Open in Teams</span>
                      <ServiceLogo id="teams" size={14} />
                    </a>
                  ) : null}
                  {isLocallyHidden ? (
                    <button
                      type="button"
                      className="df-bento-pill-btn df-bento-pill-btn--compact"
                      onClick={() => onUnhideItem(item.id)}
                    >
                      <span>Restore to queue</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="df-bento-pill-btn df-bento-pill-btn--compact"
                      title="Hides locally in DayFlow until tomorrow (source item stays unchanged)"
                      onClick={() => {
                        setExpandedQueueId(null);
                        setFrozenQueue(null);
                        onHideItem(item.id, item.fingerprint, displayTitle);
                      }}
                    >
                      <Icon name="eye-off" size={13} />
                      <span>Hide until tomorrow</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="df-bento-pill-btn df-bento-pill-btn--compact"
                    onClick={() =>
                      onOpenGlancePrompt(
                        `Summarize next steps for "${item.title}" (${item.sourceLabel}).`,
                      )
                    }
                  >
                    <Icon name="sparkles" size={13} />
                    <span>Glance AI</span>
                  </button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="df-hub-command">
      {/* Column 1: Salience-Grouped Action Queue */}
      <article className="df-bento-card df-cmd-pane df-cmd-queue" aria-label="Action queue">
        <div className="df-bento-card__head">
          <div className="df-bento-title-group">
            <h2 className="df-bento-title">Action Queue</h2>
            {displayedQueue.totalVisible > 0 ? (
              <span className="df-ws-badge df-ws-tabular">{displayedQueue.totalVisible}</span>
            ) : null}
            {displayedQueue.hiddenCount > 0 ? (
              <button
                type="button"
                className="df-cmd-quiet-link"
                onClick={() => setShowHidden((prev) => !prev)}
              >
                {showHidden ? 'Hide dismissed' : `${displayedQueue.hiddenCount} hidden`}
              </button>
            ) : null}
          </div>
          <div className="df-bento-head-actions">
            {pendingNewCount > 0 ? (
              <button type="button" className="df-cmd-new-pill" onClick={applyPendingQueueUpdate}>
                <Icon name="refresh-cw" size={12} />
                <span>{pendingNewCount} new · Update</span>
              </button>
            ) : null}
            <button
              type="button"
              className="df-bento-pill-btn df-bento-pill-btn--compact"
              onClick={() => onOpenMailStudio()}
            >
              <Icon name="maximize-2" size={12} />
              <span>Mail Studio</span>
            </button>
          </div>
        </div>

        {syncIssues.length > 0 ? (
          <div className="df-cmd-notice" role="status">
            <span>Could not refresh {syncIssues.join(', ')} — showing last available items.</span>
            <button type="button" className="df-cmd-quiet-link" onClick={onRefresh}>
              Retry
            </button>
          </div>
        ) : null}

        {availableFilterCount > 1 ? (
          <fieldset className="df-hub-tabs df-cmd-filters" aria-label="Filter action queue">
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              All ({displayedQueue.counts.all})
            </button>
            {hasAnyMail || displayedQueue.counts.mail > 0 ? (
              <button
                type="button"
                className="df-cat-chip"
                aria-pressed={filter === 'mail'}
                onClick={() => setFilter('mail')}
              >
                Mail ({displayedQueue.counts.mail})
              </button>
            ) : null}
            {slackStatus.connected ||
            microsoftStatus.teams ||
            displayedQueue.counts.mentions > 0 ? (
              <button
                type="button"
                className="df-cat-chip"
                aria-pressed={filter === 'mentions'}
                onClick={() => setFilter('mentions')}
              >
                Mentions ({displayedQueue.counts.mentions})
              </button>
            ) : null}
            {canvasStatus.connected ||
            githubStatus.connected ||
            googleStatus.classroom ||
            displayedQueue.counts.work > 0 ? (
              <button
                type="button"
                className="df-cat-chip"
                aria-pressed={filter === 'work'}
                onClick={() => setFilter('work')}
              >
                Tasks &amp; PRs ({displayedQueue.counts.work})
              </button>
            ) : null}
          </fieldset>
        ) : null}

        <div className="df-cmd-scroll">
          {displayedQueue.groups.length > 0 ? (
            <div className="df-cmd-groups">
              {displayedQueue.groups.map((group) => (
                <section key={group.id} className="df-cmd-group" aria-label={group.label}>
                  <div className="df-cmd-group__head">
                    <h3 className="df-cmd-group__label">{group.label}</h3>
                    <span className="df-cmd-group__count df-ws-tabular">{group.items.length}</span>
                  </div>
                  <div className="df-cmd-group__rows">{group.items.map(renderQueueRow)}</div>
                </section>
              ))}

              {displayedQueue.overflowMailCount > 0 ? (
                <button
                  type="button"
                  className="df-cmd-overflow-btn"
                  onClick={() => onOpenMailStudio()}
                >
                  <span>
                    View {displayedQueue.overflowMailCount} more{' '}
                    {displayedQueue.overflowMailCount === 1 ? 'message' : 'messages'} in Mail Studio
                  </span>
                  <Icon name="arrow-right" size={14} />
                </button>
              ) : null}
            </div>
          ) : (
            <div className="df-cmd-empty">
              {!hasAnyMail && !hasAnyCollab ? (
                <>
                  <h3>Connect mail or work tools</h3>
                  <p>
                    Link Gmail, Outlook, Apple Mail, Slack, GitHub, or Canvas to triage everything
                    waiting on you in one queue.
                  </p>
                  <div className="df-hub-item__actions">
                    <button
                      type="button"
                      className="df-bento-cta"
                      onClick={() => onOpenConnections('google')}
                    >
                      Connect Mail
                    </button>
                    <button
                      type="button"
                      className="df-bento-pill-btn"
                      onClick={() => onOpenConnections('imap')}
                    >
                      IMAP / SMTP
                    </button>
                  </div>
                </>
              ) : syncIssues.length > 0 ? (
                <>
                  <h3>Waiting for sync</h3>
                  <p>
                    {syncIssues.join(', ')} couldn&apos;t refresh just now. Retry or check your
                    connection status.
                  </p>
                  <div className="df-hub-item__actions">
                    <button type="button" className="df-bento-cta" onClick={onRefresh}>
                      Retry sync
                    </button>
                    <button
                      type="button"
                      className="df-bento-pill-btn"
                      onClick={() => onOpenConnections()}
                    >
                      Connections
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <Icon name="circle-check" size={22} />
                  <h3>Nothing waiting on you</h3>
                  <p>
                    {displayedQueue.hiddenCount > 0
                      ? `${displayedQueue.hiddenCount} read-only ${displayedQueue.hiddenCount === 1 ? 'item is' : 'items are'} hidden until tomorrow.`
                      : 'Your connected mail, mentions, PR reviews, and deadlines are clear.'}
                  </p>
                  <div className="df-hub-item__actions">
                    {displayedQueue.hiddenCount > 0 ? (
                      <button
                        type="button"
                        className="df-bento-pill-btn"
                        onClick={onClearAllHidden}
                      >
                        Restore hidden items
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="df-bento-pill-btn"
                      onClick={() => onOpenCompose()}
                    >
                      Compose email
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </article>

      {/* Column 2: Chronological Today Agenda with Honest Open-Gap Rows */}
      <article className="df-bento-card df-cmd-pane df-cmd-today" aria-label="Today agenda">
        <div className="df-bento-card__head">
          <div className="df-bento-title-group">
            <h2 className="df-bento-title">{dayHeading.primary}</h2>
            <span className="df-hub-item__meta">{dayHeading.secondary}</span>
          </div>
          <div className="df-bento-head-actions">
            <div className="df-cmd-day-nav">
              <button
                type="button"
                className="df-ws-icon-btn df-cmd-day-btn"
                aria-label="Previous day"
                onClick={() => setSelectedDay((d) => addLocalDays(d, -1))}
              >
                <Icon name="chevron-left" size={14} />
              </button>
              {!agenda.isToday ? (
                <button
                  type="button"
                  className="df-bento-pill-btn df-bento-pill-btn--compact"
                  onClick={() => setSelectedDay(today)}
                >
                  Today
                </button>
              ) : null}
              <button
                type="button"
                className="df-ws-icon-btn df-cmd-day-btn"
                aria-label="Next day"
                onClick={() => setSelectedDay((d) => addLocalDays(d, 1))}
              >
                <Icon name="chevron-right" size={14} />
              </button>
            </div>
            {canWriteCalendar ? (
              <button
                type="button"
                className="df-bento-pill-btn df-bento-pill-btn--compact"
                onClick={() => (blockOpen ? setBlockOpen(false) : openQuickAddEvent())}
              >
                <Icon name="plus" size={12} />
                <span>Add</span>
              </button>
            ) : null}
            <button
              type="button"
              className="df-bento-pill-btn df-bento-pill-btn--compact"
              onClick={() => onOpenCalendarStudio()}
            >
              <Icon name="maximize-2" size={12} />
              <span>Studio</span>
            </button>
          </div>
        </div>

        {blockOpen && canWriteCalendar ? (
          <form className="df-cmd-block-form" onSubmit={(e) => void handleScheduleBlock(e)}>
            <div className="df-cmd-block-form__head">
              <strong>
                Schedule on{' '}
                {effectiveBlockProvider === 'microsoft' ? 'Outlook Calendar' : 'Google Calendar'}
              </strong>
              <button
                type="button"
                className="df-ws-icon-btn df-cmd-day-btn"
                aria-label="Close schedule form"
                onClick={() => setBlockOpen(false)}
              >
                <Icon name="x" size={13} />
              </button>
            </div>
            <input
              type="text"
              className="df-ws-search-input df-cmd-block-input"
              aria-label="Event title"
              placeholder="Focus block or meeting title"
              value={blockTitle}
              onChange={(e) => setBlockTitle(e.target.value)}
              required
            />
            <div className="df-cmd-block-form__times">
              <label>
                <span>Start</span>
                <input
                  type="datetime-local"
                  className="df-ws-search-input df-cmd-block-input"
                  value={blockStart}
                  onChange={(e) => setBlockStart(e.target.value)}
                  required
                />
              </label>
              <label>
                <span>End</span>
                <input
                  type="datetime-local"
                  className="df-ws-search-input df-cmd-block-input"
                  value={blockEnd}
                  onChange={(e) => setBlockEnd(e.target.value)}
                  required
                />
              </label>
            </div>
            <div className="df-cmd-block-form__foot">
              <div className="df-hub-tabs">
                {canWriteGoogleCal && canWriteMsCal ? (
                  <>
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={effectiveBlockProvider === 'google'}
                      onClick={() => setBlockProvider('google')}
                    >
                      <span>Google</span>
                      <ServiceLogo id="gcal" size={14} />
                    </button>
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={effectiveBlockProvider === 'microsoft'}
                      onClick={() => setBlockProvider('microsoft')}
                    >
                      <span>Outlook</span>
                      <ServiceLogo id="ocal" size={14} />
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={blockAddVideo}
                  onClick={() => setBlockAddVideo((v) => !v)}
                >
                  <span>{effectiveBlockProvider === 'microsoft' ? 'Teams link' : 'Meet link'}</span>
                  <ServiceLogo
                    id={effectiveBlockProvider === 'microsoft' ? 'teams' : 'gmeet'}
                    size={14}
                  />
                </button>
              </div>
              <button type="submit" className="df-bento-cta df-cmd-action-btn" disabled={blockBusy}>
                {blockBusy ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        ) : null}

        {agenda.allDayEvents.length > 0 ? (
          <section className="df-cmd-allday" aria-label="All-day events">
            <span className="df-cmd-allday__label">All day</span>
            <div className="df-cmd-allday__pills">
              {agenda.allDayEvents.map((ev) => (
                <button
                  key={`${ev.source}-${ev.id}`}
                  type="button"
                  className={`df-cmd-allday__pill ${sourceToneClass(ev.source)}`}
                  onClick={() => onOpenCalendarStudio(ev.id)}
                >
                  {masked ? '••••' : ev.title}
                </button>
              ))}
            </div>
          </section>
        ) : null}

        <div className="df-cmd-scroll">
          {!hasAnyCalendar && !hasAgendaTask ? (
            <div className="df-cmd-empty">
              <Icon name="calendar-days" size={22} />
              <h3>No calendar connected</h3>
              <p>
                Connect Google Calendar, Outlook, or an ICS feed to see today&apos;s schedule and
                open gaps here.
              </p>
              <div className="df-hub-item__actions">
                <button
                  type="button"
                  className="df-bento-cta"
                  onClick={() => onOpenConnections('google')}
                >
                  <span>Connect Calendar</span>
                  <span className="df-service-logo-pair" aria-hidden="true">
                    <ServiceLogo id="gcal" size={14} />
                    <ServiceLogo id="ocal" size={14} />
                  </span>
                </button>
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() => onOpenConnections('ics')}
                >
                  <span>Add ICS URL</span>
                  <ServiceLogo id="ics" size={14} />
                </button>
              </div>
            </div>
          ) : agendaRows.length > 0 ? (
            <div className="df-cmd-agenda">
              {agendaRows.map((row) => {
                if (row.kind === 'now') {
                  return (
                    <div key={row.id} className="df-cmd-now">
                      <span className="df-cmd-now__dot" aria-hidden="true" />
                      <span className="df-cmd-now__label df-ws-tabular">{row.timeLabel} · Now</span>
                      <span className="df-cmd-now__rule" aria-hidden="true" />
                    </div>
                  );
                }
                if (row.kind === 'task') {
                  return (
                    <div key={row.id} className="df-cmd-event">
                      <div className="df-cmd-event__row">
                        <button
                          type="button"
                          className="df-cmd-event__hit"
                          aria-label={
                            masked
                              ? `Task due at ${row.timeLabel}`
                              : `Task: ${row.task.title}, due at ${row.timeLabel}`
                          }
                          onClick={() => onOpenTask(row.task.id)}
                        >
                          <div className="df-cmd-event__time df-ws-tabular">
                            <strong>{row.timeLabel}</strong>
                          </div>
                          <div className="df-cmd-event__body">
                            <div className="df-cmd-event__top">
                              <strong className="df-cmd-event__title">
                                {masked ? '••••' : row.task.title}
                              </strong>
                              <span className="df-mini-tag">Task</span>
                            </div>
                          </div>
                        </button>
                      </div>
                    </div>
                  );
                }
                if (row.kind === 'gap') {
                  return (
                    <div key={row.id} className="df-cmd-gap">
                      <div className="df-cmd-gap__copy">
                        <strong className="df-ws-tabular">{row.durationLabel}</strong>
                        <span>No events on connected calendars</span>
                        <small className="df-ws-tabular">{row.rangeLabel}</small>
                      </div>
                      {canWriteCalendar ? (
                        <button
                          type="button"
                          className="df-bento-pill-btn df-bento-pill-btn--compact"
                          onClick={() => openBlockFormForGap(row.startMs, row.endMs)}
                        >
                          <Icon name="plus" size={12} />
                          <span>Block</span>
                        </button>
                      ) : null}
                    </div>
                  );
                }

                const ev = row.event;
                const isExpanded = expandedEventId === row.id;
                const attendeeCount = ev.attendees?.length ?? 0;
                const evTitle = masked ? '••••' : ev.title;
                const evLocation = ev.location ? (masked ? '••••' : ev.location) : '';
                return (
                  <div
                    key={row.id}
                    className={[
                      'df-cmd-event',
                      sourceToneClass(ev.source),
                      row.isLive ? 'df-cmd-event--live' : '',
                      row.isPast ? 'df-cmd-event--past' : '',
                      isExpanded ? 'df-cmd-event--expanded' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <div className="df-cmd-event__row">
                      <button
                        type="button"
                        className="df-cmd-event__hit"
                        aria-expanded={isExpanded}
                        aria-label={
                          masked
                            ? `Calendar event at ${row.timeLabel}`
                            : `${ev.title} at ${row.timeLabel}`
                        }
                        onClick={() =>
                          setExpandedEventId((prev) => (prev === row.id ? null : row.id))
                        }
                      >
                        <div className="df-cmd-event__time df-ws-tabular">
                          <strong>{row.timeLabel}</strong>
                          <small>{row.durationLabel}</small>
                        </div>
                        <div className="df-cmd-event__body">
                          <div className="df-cmd-event__top">
                            <strong className="df-cmd-event__title">{evTitle}</strong>
                            <span className="df-mini-tag">{formatCalendarSource(ev)}</span>
                          </div>
                          {evLocation ? (
                            <span className="df-cmd-event__meta">{evLocation}</span>
                          ) : null}
                        </div>
                      </button>
                      {ev.meetingUrl ? (
                        <a
                          className={
                            row.isLive
                              ? 'df-bento-cta df-cmd-join-btn'
                              : 'df-bento-pill-btn df-bento-pill-btn--compact'
                          }
                          href={ev.meetingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <Icon name="video" size={12} />
                          <span>Join</span>
                        </a>
                      ) : null}
                    </div>

                    {isExpanded ? (
                      <div className="df-cmd-event__drawer">
                        <div className="df-cmd-event__details">
                          <span>{formatEventTime(ev.start, ev.allDay)}</span>
                          {attendeeCount > 0 ? (
                            <span>
                              · {attendeeCount} {attendeeCount === 1 ? 'attendee' : 'attendees'}
                            </span>
                          ) : null}
                        </div>
                        {ev.description ? (
                          <p className="df-cmd-row__preview">
                            {masked ? 'Masked by Privacy Curtain' : ev.description.slice(0, 220)}
                          </p>
                        ) : null}
                        <div className="df-cmd-row__actions">
                          <button
                            type="button"
                            className="df-bento-pill-btn df-bento-pill-btn--compact"
                            onClick={() => onOpenCalendarStudio(ev.id)}
                          >
                            <Icon name="calendar-days" size={12} />
                            <span>Open in Calendar Studio</span>
                          </button>
                          {ev.attendees && ev.attendees.length > 0 ? (
                            <button
                              type="button"
                              className="df-bento-pill-btn df-bento-pill-btn--compact"
                              onClick={() => {
                                const recipients = ev.attendees
                                  ?.filter((a) => !a.self && a.email)
                                  .map((a) => a.email)
                                  .join(', ');
                                onOpenCompose({
                                  to: recipients || '',
                                  subject: `Follow-up: ${ev.title}`,
                                  heading: ev.title,
                                  body: 'Thanks everyone for the time today.\n\nKey takeaways:\n- ',
                                  template: 'meeting-followup',
                                });
                              }}
                            >
                              <Icon name="mail" size={12} />
                              <span>Email attendees</span>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="df-cmd-empty">
              <Icon name="calendar-days" size={20} />
              <h3>No events on connected calendars</h3>
              <p>
                {agenda.isToday
                  ? 'Nothing else scheduled for the rest of today.'
                  : `Nothing scheduled on ${dayHeading.secondary}.`}
              </p>
              {canWriteCalendar ? (
                <button type="button" className="df-bento-pill-btn" onClick={openQuickAddEvent}>
                  <Icon name="plus" size={13} />
                  <span>Schedule event</span>
                </button>
              ) : null}
            </div>
          )}
        </div>

        {calendarCoverageLabel ? (
          <footer className="df-cmd-pane__foot">
            <span>Showing: {calendarCoverageLabel}</span>
          </footer>
        ) : null}
      </article>
    </div>
  );
}
