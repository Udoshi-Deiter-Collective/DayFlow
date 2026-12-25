import { type JSX, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toLocalDate } from '../../content-host/task-dates';
import { lazyView } from '../../version/lazyPart';
import {
  EMPTY_SPOTIFY_HUB_STATUS,
  fetchSpotifyStatus,
  type SpotifyHubStatus,
} from '../api/spotifyApi';
import { GlanceLauncher } from '../glance/GlanceLauncher';
import {
  clearGlanceHubSurface,
  DICTATION_OFFERS,
  setGlanceHubSurface,
  subscribeHubSurfaceTabRequests,
} from '../glance/glanceSurfaceContext';
import type { NoteSource } from '../notebook/itemNote';
import { livePages } from '../notebook/notebookModel';
import { consumePageFocus, focusPage, usePageFocus } from '../notebook/pageFocus';
import { usePages } from '../notebook/pagesStore';
import { useScenarios } from '../scenarios/scenariosStore';
import { accountScope } from '../state/accountScope';
import { useAuth } from '../state/authStore';
import { useBoard } from '../state/boardStore';
import { createTaskActions } from '../tasks/taskActions';
import { focusTask, useTaskFocus } from '../tasks/taskFocus';
import { selectTasks } from '../tasks/taskModel';
import { tasksStoreFor, useTasks } from '../tasks/tasksStore';
import { Icon } from '../ui/Icon';
import { Popover } from '../ui/Popover';
import { resolveServiceLogoId, ServiceLogo } from '../ui/ServiceLogo';
import { showToast, showUndoToast } from '../ui/Toast';
import { CalendarStudio } from './CalendarStudio';
import { type ConnectionProviderSection, ConnectionsDialog } from './ConnectionsDialog';
import { HubCommandDeck } from './HubCommandDeck';
import { HubWorkspaceTab } from './HubWorkspaceTab';
import {
  type CanvasHubStatus,
  type DropboxHubStatus,
  type DropboxRecentResult,
  EMPTY_CANVAS_HUB_STATUS,
  EMPTY_DROPBOX_HUB_STATUS,
  EMPTY_GITHUB_HUB_STATUS,
  EMPTY_GOOGLE_HUB_STATUS,
  EMPTY_IMAP_HUB_STATUS,
  EMPTY_MICROSOFT_HUB_STATUS,
  EMPTY_SLACK_HUB_STATUS,
  fetchCanvasHubStatus,
  fetchCanvasUpcoming,
  fetchDropboxHubStatus,
  fetchDropboxRecent,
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
  performGoogleGmailAction,
  performImapMailAction,
  performMicrosoftMailAction,
  type SlackHubStatus,
  saveIcsSubscriptions,
} from './hubApi';
import {
  buildAppLauncherModel,
  emailCanonicalId,
  type HubHiddenMap,
  loadHubHiddenMap,
  nextLocalMidnightMs,
  saveHubHiddenMap,
} from './hubCommandModel';
import {
  formatCompactUpNextMeta,
  formatHubSuiteTitle,
  summarizeHubConnections,
} from './hubHeaderModel';
import { evaluateHubSalience } from './hubSalience';
import {
  formatCountdown,
  isSameLocalDay,
  parseEventBounds,
  startOfLocalDay,
} from './hubStudioUtils';
import { type MailComposeSeed, MailStudio } from './MailStudio';
import './hub.css';

const HubNotebookTab = lazyView(() =>
  import('../notebook/HubNotebookTab').then((m) => m.HubNotebookTab),
);
const HubTasksTab = lazyView(() => import('../tasks/HubTasksTab').then((m) => m.HubTasksTab));

export interface HubViewProps {
  readonly glanceOpen: boolean;
  readonly onToggleGlance: () => void;
  readonly onOpenGlancePrompt: (prompt: string) => void;
  readonly onOpenScenarios: () => void;
  readonly onNavigateLogin: () => void;
  readonly onOpenMessages: () => void;
}

type HubSurfaceTab = 'command' | 'mail' | 'calendar' | 'tasks' | 'notebook' | 'workspace';

const ARCHIVE_UNDO_MS = 6_000;

/**
 * DayFlow Application Hub (`/hub`) — Unified Command Bar + Salience Action Queue & Today Agenda
 * + Zero Mail & React Email Studio + Spatial Calendar Studio + Dedicated Workspace App Dock.
 */
const NO_DROPBOX_FILES: DropboxRecentResult = { files: [], complete: true };
const DROPBOX_CONTINUE_MS = 1_500;

export function HubView({
  glanceOpen,
  onToggleGlance,
  onOpenGlancePrompt,
  onOpenScenarios,
  onNavigateLogin,
  onOpenMessages,
}: HubViewProps): JSX.Element {
  const { account, hasLiveSession, getAccessToken } = useAuth();
  const { state: boardState, toggleBookmark, setHubSignals } = useBoard();
  const { state: scenarioState } = useScenarios();

  const [hubTab, setHubTab] = useState<HubSurfaceTab>('command');
  const taskScope = accountScope(account);
  const { tasks } = useTasks(taskScope);
  const { pages: notebookPages } = usePages(taskScope);
  const taskActions = useMemo(() => createTaskActions(tasksStoreFor(taskScope)), [taskScope]);
  const taskFocus = useTaskFocus();
  useEffect(() => {
    if (taskFocus.id !== null) setHubTab('tasks');
  }, [taskFocus]);
  const pageFocus = usePageFocus();
  useEffect(() => {
    if (pageFocus.id !== null) setHubTab('notebook');
  }, [pageFocus]);
  useEffect(() => subscribeHubSurfaceTabRequests(setHubTab), []);
  const [mailFolder, setMailFolder] = useState<HubMailFolder>('inbox');
  const [focusedEmailId, setFocusedEmailId] = useState<string | null>(null);
  const [composeSeed, setComposeSeed] = useState<MailComposeSeed | null>(null);
  const [focusedEventId, setFocusedEventId] = useState<string | null>(null);

  const [googleStatus, setGoogleStatus] = useState<GoogleHubStatus>(EMPTY_GOOGLE_HUB_STATUS);
  const [microsoftStatus, setMicrosoftStatus] = useState<MicrosoftHubStatus>(
    EMPTY_MICROSOFT_HUB_STATUS,
  );
  const [imapStatus, setImapStatus] = useState<ImapHubStatus>(EMPTY_IMAP_HUB_STATUS);
  const [canvasStatus, setCanvasStatus] = useState<CanvasHubStatus>(EMPTY_CANVAS_HUB_STATUS);
  const [slackStatus, setSlackStatus] = useState<SlackHubStatus>(EMPTY_SLACK_HUB_STATUS);
  const [githubStatus, setGithubStatus] = useState<GithubHubStatus>(EMPTY_GITHUB_HUB_STATUS);
  const [dropboxStatus, setDropboxStatus] = useState<DropboxHubStatus>(EMPTY_DROPBOX_HUB_STATUS);
  const [spotifyStatus, setSpotifyStatus] = useState<SpotifyHubStatus>(EMPTY_SPOTIFY_HUB_STATUS);

  const [gmailEmails, setGmailEmails] = useState<readonly HubEmailItem[]>([]);
  const [outlookEmails, setOutlookEmails] = useState<readonly HubEmailItem[]>([]);
  const [imapEmails, setImapEmails] = useState<readonly HubEmailItem[]>([]);
  const [gmailUnread, setGmailUnread] = useState(0);
  const [outlookUnread, setOutlookUnread] = useState(0);
  const [imapUnread, setImapUnread] = useState(0);
  const [imapUnreadByAccount, setImapUnreadByAccount] = useState<Record<string, number>>({});

  const [googleEvents, setGoogleEvents] = useState<readonly HubCalendarEvent[]>([]);
  const [microsoftEvents, setMicrosoftEvents] = useState<readonly HubCalendarEvent[]>([]);
  const [icsSubscriptions, setIcsSubscriptions] = useState<readonly IcsSubscription[]>(() =>
    loadIcsSubscriptions(),
  );
  const [icsEvents, setIcsEvents] = useState<readonly HubCalendarEvent[]>([]);
  const [googleDriveFiles, setGoogleDriveFiles] = useState<readonly HubDriveFile[]>([]);
  const [oneDriveFiles, setOneDriveFiles] = useState<readonly HubDriveFile[]>([]);
  const [dropboxRecent, setDropboxRecent] = useState<DropboxRecentResult>(NO_DROPBOX_FILES);
  const [classroomAssignments, setClassroomAssignments] = useState<readonly HubAssignment[]>([]);
  const [canvasAssignments, setCanvasAssignments] = useState<readonly HubAssignment[]>([]);
  const [githubItems, setGithubItems] = useState<readonly HubGithubItem[]>([]);
  const [teamsChats, setTeamsChats] = useState<readonly HubTeamsChat[]>([]);
  const [teamsAvailable, setTeamsAvailable] = useState(true);
  const [slackMentions, setSlackMentions] = useState<readonly HubSlackMention[]>([]);
  const [slackAvailable, setSlackAvailable] = useState(true);
  const [syncIssues, setSyncIssues] = useState<readonly string[]>([]);
  const [loading, setLoading] = useState(false);

  // Local hide registry (for read-only Slack/Teams/GitHub/Canvas items) & optimistic archive set
  const [hiddenMap, setHiddenMap] = useState<HubHiddenMap>(() => loadHubHiddenMap());
  const [archivedEmailIds, setArchivedEmailIds] = useState<ReadonlySet<string>>(() => new Set());
  const pendingArchivesRef = useRef<Map<string, { timer: number; commit: () => Promise<void> }>>(
    new Map(),
  );

  // Dialog & Popover states
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [connectionsFocus, setConnectionsFocus] = useState<ConnectionProviderSection | null>(null);
  const [connectionsMenuOpen, setConnectionsMenuOpen] = useState(false);
  const connectionsBtnRef = useRef<HTMLButtonElement | null>(null);

  const [appsMenuOpen, setAppsMenuOpen] = useState(false);
  const [appsQuery, setAppsQuery] = useState('');
  const [appsAllScenarios, setAppsAllScenarios] = useState(false);
  const appsBtnRef = useRef<HTMLButtonElement | null>(null);

  const masked = boardState.tuning.privacy;
  const activeScenarios = scenarioState.active;
  const suiteTitle = useMemo(() => formatHubSuiteTitle(activeScenarios), [activeScenarios]);

  const connectionsSummary = useMemo(
    () =>
      summarizeHubConnections({
        googleStatus,
        microsoftStatus,
        imapStatus,
        icsSubscriptions,
        canvasStatus,
        slackStatus,
        githubStatus,
        dropboxStatus,
        spotifyStatus,
        masked,
      }),
    [
      canvasStatus,
      dropboxStatus,
      githubStatus,
      googleStatus,
      icsSubscriptions,
      imapStatus,
      masked,
      microsoftStatus,
      slackStatus,
      spotifyStatus,
    ],
  );

  const appLauncher = useMemo(
    () =>
      buildAppLauncherModel({
        activeScenarios,
        customServices: scenarioState.customServices,
        query: appsQuery,
        includeAllScenarios: appsAllScenarios,
      }),
    [activeScenarios, appsAllScenarios, appsQuery, scenarioState.customServices],
  );

  const closeConnectionsMenu = useCallback((restoreFocus?: boolean): void => {
    setConnectionsMenuOpen(false);
    if (restoreFocus) connectionsBtnRef.current?.focus();
  }, []);

  const closeAppsMenu = useCallback((restoreFocus?: boolean): void => {
    setAppsMenuOpen(false);
    setAppsQuery('');
    setAppsAllScenarios(false);
    if (restoreFocus) appsBtnRef.current?.focus();
  }, []);

  // Flush any pending delayed email archives if the user leaves Hub before the undo window ends.
  useEffect(() => {
    const pending = pendingArchivesRef.current;
    return () => {
      for (const entry of pending.values()) {
        window.clearTimeout(entry.timer);
        void entry.commit();
      }
      pending.clear();
    };
  }, []);

  const refreshHub = useCallback(async (): Promise<void> => {
    setLoading(true);
    const token = hasLiveSession ? getAccessToken() : null;
    const [gStatus, mStatus, iStatus, cStatus, sStatus, ghStatus, dStatus, spStatus] =
      await Promise.all([
        fetchGoogleHubStatus(token),
        fetchMicrosoftHubStatus(token),
        fetchImapHubStatus(token),
        fetchCanvasHubStatus(token),
        fetchSlackHubStatus(token),
        fetchGithubHubStatus(token),
        fetchDropboxHubStatus(token),
        fetchSpotifyStatus(token),
      ]);
    setGoogleStatus(gStatus);
    setMicrosoftStatus(mStatus);
    setImapStatus(iStatus);
    setCanvasStatus(cStatus);
    setSlackStatus(sStatus);
    setGithubStatus(ghStatus);
    setDropboxStatus(dStatus);
    setSpotifyStatus(spStatus);

    const now = new Date();
    const calTimeMin = new Date(now.getTime() - 10 * 86_400_000).toISOString();
    const calTimeMax = new Date(now.getTime() + 45 * 86_400_000).toISOString();
    const nextIssues: string[] = [];

    const tasks: Promise<void>[] = [];
    if (gStatus.connected && gStatus.gmail) {
      tasks.push(
        fetchGoogleGmailSummary(token, { folder: mailFolder, max: 24 }).then((g) => {
          if (g.syncError) {
            nextIssues.push('Gmail');
          } else {
            setGmailUnread(g.unreadEstimate);
            setGmailEmails(g.messages);
          }
        }),
      );
    } else {
      setGmailUnread(0);
      setGmailEmails([]);
    }

    if (mStatus.connected && mStatus.mail) {
      tasks.push(
        fetchMicrosoftMailSummary(token, { folder: mailFolder, max: 24 }).then((m) => {
          if (m.syncError) {
            nextIssues.push('Outlook');
          } else {
            setOutlookUnread(m.unreadEstimate);
            setOutlookEmails(m.messages);
          }
        }),
      );
    } else {
      setOutlookUnread(0);
      setOutlookEmails([]);
    }

    if (iStatus.connected && iStatus.accounts.length > 0) {
      tasks.push(
        fetchImapMailSummary(token, { folder: mailFolder, max: 16 }).then((im) => {
          if (im.syncError) {
            nextIssues.push('IMAP mail');
          } else {
            setImapUnread(im.unreadEstimate);
            setImapUnreadByAccount(im.unreadByAccount);
            setImapEmails(im.messages);
          }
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

    if (dStatus.connected) {
      tasks.push(
        fetchDropboxRecent(token).then((recent) => {
          if (recent) setDropboxRecent(recent);
          else nextIssues.push('Dropbox');
        }),
      );
    } else {
      setDropboxRecent(NO_DROPBOX_FILES);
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
    setSyncIssues(nextIssues);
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

  // A large Dropbox takes the relay several requests to read; each one carries on from the last.
  useEffect(() => {
    if (dropboxRecent.complete) return;
    let current = true;
    const timer = setTimeout(() => {
      void fetchDropboxRecent(hasLiveSession ? getAccessToken() : null).then((next) => {
        if (current) setDropboxRecent((shown) => next ?? { ...shown, complete: true });
      });
    }, DROPBOX_CONTINUE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [dropboxRecent, getAccessToken, hasLiveSession]);

  const allDriveFiles = useMemo(() => {
    const combined = [...googleDriveFiles, ...oneDriveFiles, ...dropboxRecent.files];
    combined.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
    return combined;
  }, [dropboxRecent.files, googleDriveFiles, oneDriveFiles]);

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

  const unreadCount = gmailUnread + outlookUnread + imapUnread;

  const allCalendarEvents = useMemo(
    () => mergeAndSortCalendarEvents([googleEvents, microsoftEvents, icsEvents]),
    [googleEvents, microsoftEvents, icsEvents],
  );
  const upNext = useMemo(() => findUpNextEvent(allCalendarEvents), [allCalendarEvents]);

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

  // Real provider Archive with a 6-second undo window before sending PATCH to the mailbox.
  const handleArchiveEmail = useCallback(
    (msg: HubEmailItem): void => {
      const key = emailCanonicalId(msg);
      setArchivedEmailIds((prev) => new Set(prev).add(key));

      const commit = async (): Promise<void> => {
        pendingArchivesRef.current.delete(key);
        const token = hasLiveSession ? getAccessToken() : null;
        const res =
          msg.source === 'outlook'
            ? await performMicrosoftMailAction(token, msg.id, 'archive')
            : msg.source === 'imap'
              ? await performImapMailAction(token, {
                  accountId: msg.accountId ?? '',
                  uid: msg.id,
                  folder: mailFolder,
                  action: 'archive',
                })
              : await performGoogleGmailAction(token, msg.id, 'archive');
        if (!res.ok) {
          setArchivedEmailIds((prev) => {
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
          showToast(`Could not archive: ${res.error}`);
        }
      };

      const timer = window.setTimeout(() => {
        void commit();
      }, ARCHIVE_UNDO_MS);
      pendingArchivesRef.current.set(key, { timer, commit });

      const label = masked ? 'Archived message' : `Archived "${msg.subject.slice(0, 42)}"`;
      showToast(label, {
        durationMs: ARCHIVE_UNDO_MS,
        action: {
          label: 'Undo',
          onClick: () => {
            const pending = pendingArchivesRef.current.get(key);
            if (pending) {
              window.clearTimeout(pending.timer);
              pendingArchivesRef.current.delete(key);
            }
            setArchivedEmailIds((prev) => {
              const next = new Set(prev);
              next.delete(key);
              return next;
            });
          },
        },
      });
    },
    [getAccessToken, hasLiveSession, mailFolder, masked],
  );

  const handleHideItem = useCallback((id: string, fingerprint: string, label: string): void => {
    const untilMs = nextLocalMidnightMs();
    setHiddenMap((prev) => {
      const next: HubHiddenMap = { ...prev, [id]: { untilMs, fingerprint } };
      saveHubHiddenMap(next);
      return next;
    });
    showUndoToast(
      `Hidden "${label.slice(0, 36)}" until tomorrow`,
      'Source item stays unchanged',
      () => {
        setHiddenMap((prev) => {
          const next = { ...prev };
          delete next[id];
          saveHubHiddenMap(next);
          return next;
        });
      },
    );
  }, []);

  const handleUnhideItem = useCallback((id: string): void => {
    setHiddenMap((prev) => {
      const next = { ...prev };
      delete next[id];
      saveHubHiddenMap(next);
      return next;
    });
  }, []);

  const handleClearAllHidden = useCallback((): void => {
    setHiddenMap({});
    saveHubHiddenMap({});
  }, []);

  const openMailStudioWithMessage = (msg?: HubEmailItem): void => {
    if (msg) {
      const key =
        msg.source === 'imap' ? `imap:${msg.accountId ?? ''}:${msg.id}` : `${msg.source}:${msg.id}`;
      setFocusedEmailId(key);
    }
    setHubTab('mail');
  };

  const openComposeStudio = (seed?: Omit<MailComposeSeed, 'key'>): void => {
    setComposeSeed({ ...(seed ?? {}), key: Date.now() });
    setHubTab('mail');
  };

  const takeNotes = (source: NoteSource): void => {
    import('../notebook/openItemNote').then(
      (m) => m.openItemNote(taskScope, source),
      () => showToast('The note was not opened. Check your connection, then try again.'),
    );
  };

  const openCalendarStudioWithEvent = (evId?: string): void => {
    setFocusedEventId(evId ?? null);
    setHubTab('calendar');
  };

  const upNextCountdown = upNext
    ? upNext.allDay
      ? 'All day'
      : formatCountdown(upNext.start, upNext.end)
    : '';
  const upNextCompactMeta = upNext ? formatCompactUpNextMeta(upNext, upNextCountdown, masked) : '';
  const upNextTooltip = upNext
    ? `${masked ? 'Upcoming event' : upNext.title} — ${formatEventTime(upNext.start, upNext.allDay)}${upNext.location ? ` · ${masked ? '••••' : upNext.location}` : ''}`
    : 'No immediate meetings — open Calendar Studio';

  const dueTaskCount = selectTasks(tasks, 'today', toLocalDate(new Date())).length;
  const openTaskCount = useMemo(
    () => tasks.filter((t) => t.deletedAt === null && t.doneAt === null).length,
    [tasks],
  );
  const liveNotebookPages = useMemo(() => livePages(notebookPages), [notebookPages]);

  // Publish live Hub surface context for Glance (strictly scrubbed under Privacy Curtain)
  useEffect(() => {
    setGlanceHubSurface({
      active: true,
      screen: hubTab,
      mailFolder,
      ...(masked
        ? {
            selectedEmail: null,
            selectedEvent: null,
            activeNotebookPage: null,
            notebookPageTitles: [],
          }
        : {
            notebookPageTitles: liveNotebookPages
              .slice(0, 12)
              .map((p) => p.title.trim() || 'Untitled'),
          }),
      counts: {
        unreadMail: unreadCount,
        todayEvents: todayEventCount,
        openTasks: openTaskCount,
        dueTasks: dueTaskCount,
        notebookPages: liveNotebookPages.length,
        driveFiles: allDriveFiles.length,
      },
    });
  }, [
    allDriveFiles.length,
    dueTaskCount,
    hubTab,
    liveNotebookPages,
    mailFolder,
    masked,
    openTaskCount,
    todayEventCount,
    unreadCount,
  ]);

  useEffect(() => () => clearGlanceHubSurface(), []);

  // On these tabs a press on Glance starts taking a task or a note down at once.
  const offer = DICTATION_OFFERS[hubTab];
  const isViewportFitTab = hubTab === 'command' || hubTab === 'workspace';

  return (
    <section
      className={
        isViewportFitTab ? 'df-hub df-hub--viewport-fit' : offer ? 'df-hub df-hub--offer' : 'df-hub'
      }
      aria-label="DayFlow Application Hub"
    >
      {/* Unified Liquid Glass Command + Live Pulse Bar */}
      <header className={upNext ? 'df-hub-bar df-hub-bar--live' : 'df-hub-bar'}>
        <div className="df-hub-bar__lead">
          <h1 className="df-hub-bar__title">{suiteTitle}</h1>
          <fieldset className="df-hub-mode-bar" aria-label="Hub workspace surface">
            <button
              type="button"
              className={
                hubTab === 'command' ? 'df-hub-mode-btn df-hub-mode-btn--active' : 'df-hub-mode-btn'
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
              title={unreadCount > 0 ? `Mail — ${unreadCount} unread` : 'Mail Studio'}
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
              title={
                todayEventCount > 0
                  ? `Calendar — ${todayEventCount} ${todayEventCount === 1 ? 'event' : 'events'} today`
                  : 'Calendar Studio'
              }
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
                hubTab === 'tasks' ? 'df-hub-mode-btn df-hub-mode-btn--active' : 'df-hub-mode-btn'
              }
              aria-pressed={hubTab === 'tasks'}
              title={dueTaskCount > 0 ? `Tasks: ${dueTaskCount} due` : 'Tasks and reminders'}
              onClick={() => setHubTab('tasks')}
            >
              <Icon name="circle-check" size={14} />
              <span>Tasks</span>
              {dueTaskCount > 0 ? (
                <span className="df-hub-mode-badge df-ws-tabular">{dueTaskCount}</span>
              ) : null}
            </button>
            <button
              type="button"
              className={
                hubTab === 'notebook'
                  ? 'df-hub-mode-btn df-hub-mode-btn--active'
                  : 'df-hub-mode-btn'
              }
              aria-pressed={hubTab === 'notebook'}
              title="Notes and pages"
              onClick={() => setHubTab('notebook')}
            >
              <Icon name="file-text" size={14} />
              <span>Notebook</span>
            </button>
            <button
              type="button"
              className={
                hubTab === 'workspace'
                  ? 'df-hub-mode-btn df-hub-mode-btn--active'
                  : 'df-hub-mode-btn'
              }
              aria-pressed={hubTab === 'workspace'}
              title="Apps, files, and collaboration workspace"
              onClick={() => setHubTab('workspace')}
            >
              <Icon name="compass" size={14} />
              <span>Workspace</span>
            </button>
          </fieldset>
        </div>

        {/* Integrated Live Day Pulse */}
        <section
          className={[
            'df-hub-pulse-pill',
            upNext ? 'df-hub-pulse-pill--live' : 'df-hub-pulse-pill--clear',
            !upNext && hubTab !== 'command' ? 'df-hub-pulse-pill--idle' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          aria-label="Live day pulse"
        >
          <button
            type="button"
            className="df-hub-pulse-pill__main"
            title={upNextTooltip}
            onClick={() =>
              upNext ? openCalendarStudioWithEvent(upNext.id) : setHubTab('calendar')
            }
          >
            <span
              className={upNext ? 'df-hub-status-dot df-hub-status-dot--live' : 'df-hub-status-dot'}
              aria-hidden="true"
            />
            {upNext ? (
              <>
                <span className="df-hub-pulse-pill__countdown">{upNextCountdown}</span>
                <span className="df-hub-pulse-pill__sep" aria-hidden="true">
                  ·
                </span>
                <strong className="df-hub-pulse-pill__title">
                  {masked ? '••••' : upNext.title}
                </strong>
                {upNextCompactMeta ? (
                  <span className="df-hub-pulse-pill__meta">· {upNextCompactMeta}</span>
                ) : null}
              </>
            ) : (
              <>
                <span className="df-hub-pulse-pill__clear">Schedule clear</span>
                <span className="df-hub-pulse-pill__meta">· Open calendar</span>
              </>
            )}
          </button>
          {upNext?.meetingUrl ? (
            <a
              className="df-hub-pulse-pill__join"
              href={upNext.meetingUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="video" size={12} />
              <span>Join</span>
            </a>
          ) : null}
        </section>

        {/* Compact Action, App Launcher & Connection Controls */}
        <div className="df-hub-bar__actions">
          <button
            type="button"
            className="df-bento-pill-btn df-hub-bar__compose"
            onClick={() => openComposeStudio()}
          >
            <Icon name="send" size={13} />
            <span>Compose</span>
          </button>

          <button
            ref={appsBtnRef}
            type="button"
            className={appsMenuOpen ? 'df-ws-icon-btn active' : 'df-ws-icon-btn'}
            aria-haspopup="dialog"
            aria-expanded={appsMenuOpen}
            aria-label="Quick app launcher"
            title="Quick launch apps & meetings"
            onClick={() => {
              setConnectionsMenuOpen(false);
              setAppsMenuOpen((prev) => !prev);
            }}
          >
            <Icon name="layout-grid" size={14} />
          </button>

          <button
            ref={connectionsBtnRef}
            type="button"
            className={
              connectionsSummary.connectedCount === 0
                ? 'df-hub-conn-trigger df-hub-conn-trigger--empty'
                : 'df-hub-conn-trigger'
            }
            aria-haspopup="menu"
            aria-expanded={connectionsMenuOpen}
            title={connectionsSummary.triggerTitle}
            onClick={() => {
              setAppsMenuOpen(false);
              setConnectionsMenuOpen((prev) => !prev);
            }}
          >
            {connectionsSummary.connectedCount > 0 ? (
              <span className="df-hub-status-dot df-hub-status-dot--live" aria-hidden="true" />
            ) : (
              <Icon name="sliders-horizontal" size={13} />
            )}
            <span>{connectionsSummary.triggerLabel}</span>
            <span className="df-ws-chevron" aria-hidden="true">
              <Icon name="chevron-right" size={13} />
            </span>
          </button>

          <button
            type="button"
            className={
              loading
                ? 'df-ws-icon-btn df-hub-sync-btn df-hub-sync-btn--busy'
                : 'df-ws-icon-btn df-hub-sync-btn'
            }
            disabled={loading}
            aria-label={loading ? 'Syncing hub' : 'Sync hub'}
            title={loading ? 'Syncing…' : 'Sync connected services'}
            onClick={() => void refreshHub()}
          >
            <Icon name="refresh-cw" size={14} />
          </button>
        </div>

        {/* Lean Quick App Launcher Popover */}
        <Popover
          open={appsMenuOpen}
          onClose={closeAppsMenu}
          anchorRef={appsBtnRef}
          align="end"
          offset={8}
          role="dialog"
          ariaLabel="Quick app launcher"
          className="df-hub-apps-popover"
        >
          <div className="df-hub-apps-popover__search">
            <label className="df-cal-search df-ws-dock-search__field">
              <Icon name="search" size={13} />
              <input
                type="search"
                placeholder="Search apps & portals…"
                aria-label="Search quick launcher apps"
                value={appsQuery}
                onChange={(e) => setAppsQuery(e.target.value)}
              />
            </label>
          </div>

          {appLauncher.quickMeetings.length > 0 ? (
            <div className="df-hub-apps-popover__section">
              <span className="df-hub-apps-popover__label">Quick meetings</span>
              <div className="df-hub-apps-popover__meetings">
                {appLauncher.quickMeetings.map((app) => (
                  <a
                    key={app.id}
                    href={app.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="df-bento-pill-btn df-bento-pill-btn--compact"
                    onClick={() => closeAppsMenu(false)}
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

          <div className="df-hub-apps-popover__section">
            <span className="df-hub-apps-popover__label">
              {appsQuery.trim() ? 'Matching apps' : 'Scenario tools'}
            </span>
            {appLauncher.pinnedApps.length > 0 || appLauncher.customPortals.length > 0 ? (
              <div className="df-hub-apps-popover__grid">
                {appLauncher.pinnedApps.map((app) => (
                  <a
                    key={app.id}
                    href={app.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="df-hub-apps-popover__tile"
                    onClick={() => closeAppsMenu(false)}
                  >
                    <span className="df-hub-apps-popover__copy">
                      <strong>{app.name}</strong>
                      <small>{app.subtitle}</small>
                    </span>
                    <ServiceLogo
                      id={resolveServiceLogoId({ id: app.id, name: app.name, url: app.url })}
                      size={18}
                    />
                  </a>
                ))}
                {appLauncher.customPortals.map((portal) => (
                  <a
                    key={portal.id}
                    href={portal.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="df-hub-apps-popover__tile"
                    onClick={() => closeAppsMenu(false)}
                  >
                    <span className="df-hub-apps-popover__copy">
                      <strong>{masked ? '••••' : portal.name}</strong>
                      <small>{portal.scenarioHint}</small>
                    </span>
                    <ServiceLogo
                      id={resolveServiceLogoId({ name: portal.name, url: portal.url })}
                      size={18}
                    />
                  </a>
                ))}
              </div>
            ) : (
              <p className="df-hub-apps-popover__empty">No apps match in this scenario.</p>
            )}
            {appLauncher.otherScenarioMatches > 0 ? (
              <button
                type="button"
                className="df-cmd-quiet-link"
                onClick={() => setAppsAllScenarios(true)}
              >
                Search all scenarios (+{appLauncher.otherScenarioMatches})
              </button>
            ) : null}
          </div>

          <hr className="df-ws-menu-sep" />
          <button
            type="button"
            className="df-ws-menu-item"
            onClick={() => {
              closeAppsMenu(false);
              setHubTab('workspace');
            }}
          >
            <Icon name="compass" size={14} />
            <span>Browse all in Workspace…</span>
          </button>
        </Popover>

        {/* Suite Connections Quick Popover */}
        <Popover
          open={connectionsMenuOpen}
          onClose={closeConnectionsMenu}
          anchorRef={connectionsBtnRef}
          align="end"
          offset={8}
          role="menu"
          ariaLabel="Connected accounts"
          className="df-hub-conn-popover"
        >
          <div className="df-hub-conn-popover__head">
            <span className="df-hub-conn-popover__title">Suite connections</span>
            <span className="df-ws-badge df-ws-tabular">
              {connectionsSummary.connectedCount}/{connectionsSummary.items.length}
            </span>
          </div>
          {connectionsSummary.items.map((item) => (
            <button
              key={item.section}
              type="button"
              role="menuitem"
              className="df-ws-menu-item df-hub-conn-popover__row"
              onClick={() => {
                setConnectionsMenuOpen(false);
                openConnections(item.section);
              }}
            >
              <span
                className={
                  item.connected ? 'df-hub-status-dot df-hub-status-dot--live' : 'df-hub-status-dot'
                }
                aria-hidden="true"
              />
              <span className="df-hub-conn-popover__copy">
                <strong>{item.label}</strong>
                <small>{item.detail}</small>
              </span>
              <span className="df-hub-conn-popover__cta">
                {item.connected ? 'Manage' : item.available ? 'Connect' : 'Off'}
              </span>
              <ServiceLogo id={resolveServiceLogoId({ id: item.section })} size={18} />
            </button>
          ))}
          <hr className="df-ws-menu-sep" />
          <button
            type="button"
            role="menuitem"
            className="df-ws-menu-item"
            onClick={() => {
              setConnectionsMenuOpen(false);
              openConnections();
            }}
          >
            <Icon name="sliders-horizontal" size={14} />
            <span>Manage all connections…</span>
          </button>
        </Popover>
      </header>

      {/* COMMAND COCKPIT (Viewport-Extending 2-Column Action Queue + Today Agenda) */}
      {hubTab === 'command' ? (
        <HubCommandDeck
          activeScenarios={activeScenarios}
          emails={allEmails}
          calendarEvents={allCalendarEvents}
          assignments={assignments}
          githubItems={githubItems}
          slackMentions={slackMentions}
          teamsChats={teamsChats}
          tasks={tasks}
          taskActions={taskActions}
          onOpenTask={focusTask}
          googleStatus={googleStatus}
          microsoftStatus={microsoftStatus}
          imapStatus={imapStatus}
          icsSubscriptions={icsSubscriptions}
          canvasStatus={canvasStatus}
          slackStatus={slackStatus}
          githubStatus={githubStatus}
          hiddenMap={hiddenMap}
          archivedEmailIds={archivedEmailIds}
          syncIssues={syncIssues}
          masked={masked}
          accessToken={hasLiveSession ? getAccessToken() : null}
          onArchiveEmail={handleArchiveEmail}
          onHideItem={handleHideItem}
          onUnhideItem={handleUnhideItem}
          onClearAllHidden={handleClearAllHidden}
          onSaveEmailBookmark={handleSaveEmailBookmark}
          onOpenMailStudio={openMailStudioWithMessage}
          onOpenCompose={openComposeStudio}
          onOpenCalendarStudio={openCalendarStudioWithEvent}
          onOpenWorkspace={() => setHubTab('workspace')}
          onOpenConnections={openConnections}
          onOpenGlancePrompt={onOpenGlancePrompt}
          onRefresh={() => void refreshHub()}
        />
      ) : null}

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
          onTakeNotes={(email) => takeNotes({ kind: 'email', email })}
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
          onTakeNotes={(event) => takeNotes({ kind: 'event', event })}
        />
      ) : null}

      {/* TASKS AND REMINDERS (local-first, its own database) */}
      {hubTab === 'tasks' ? (
        <Suspense fallback={<p className="df-hub-item__meta">Loading tasks…</p>}>
          <HubTasksTab
            key={`${taskScope}:${taskFocus.seq}`}
            scope={taskScope}
            masked={masked}
            initialTaskId={taskFocus.id}
            onOpenPage={focusPage}
          />
        </Suspense>
      ) : null}

      {/* NOTEBOOK (local-first, same database as tasks) */}
      {hubTab === 'notebook' ? (
        <Suspense fallback={<p className="df-hub-item__meta">Loading notebook…</p>}>
          <HubNotebookTab
            key={`${taskScope}:${pageFocus.seq}`}
            scope={taskScope}
            masked={masked}
            initialPageId={pageFocus.id}
            onArrived={consumePageFocus}
          />
        </Suspense>
      ) : null}

      {/* DEDICATED WORKSPACE: APP DOCK, MESSAGING THREADS, FILES & ACTIVITY */}
      {hubTab === 'workspace' ? (
        <HubWorkspaceTab
          activeScenarios={activeScenarios}
          customServices={scenarioState.customServices}
          driveFiles={allDriveFiles}
          filesLoading={!dropboxRecent.complete}
          assignments={assignments}
          githubItems={githubItems}
          slackMentions={slackMentions}
          teamsChats={teamsChats}
          microsoftStatus={microsoftStatus}
          slackStatus={slackStatus}
          teamsAvailable={teamsAvailable}
          slackAvailable={slackAvailable}
          masked={masked}
          connected={{
            slack: slackStatus.connected,
            teams: microsoftStatus.connected && microsoftStatus.teams,
            gdrive: googleStatus.connected && googleStatus.drive,
            onedrive: microsoftStatus.connected && microsoftStatus.drive,
            dropbox: dropboxStatus.connected,
            canvas: canvasStatus.connected,
            classroom: googleStatus.connected && googleStatus.classroom,
            github: githubStatus.connected,
          }}
          onOpenMessages={onOpenMessages}
          onOpenConnections={openConnections}
          onOpenScenarios={onOpenScenarios}
        />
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
        dropboxStatus={dropboxStatus}
        spotifyStatus={spotifyStatus}
        icsSubscriptions={icsSubscriptions}
        onSaveIcsSubscriptions={(next) => {
          saveIcsSubscriptions(next);
          setIcsSubscriptions(next);
        }}
        onRefresh={() => void refreshHub()}
        onNavigateLogin={onNavigateLogin}
      />

      <GlanceLauncher
        placement="corner-bottom-right"
        open={glanceOpen}
        privacyActive={masked}
        stillMotion={boardState.tuning.stillMotion}
        offer={offer}
        onToggle={offer && !glanceOpen ? () => onOpenGlancePrompt(offer.prompt) : onToggleGlance}
        onRunPrompt={onOpenGlancePrompt}
      />
    </section>
  );
}
