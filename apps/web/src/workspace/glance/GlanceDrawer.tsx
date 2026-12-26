import {
  type ComponentType,
  type FormEvent,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { contentClient } from '../../content-host/content-client';
import { useDispatch, useDispatchUnknown } from '../actions/ActionDispatchProvider';
import { fetchLiveMarketSnapshot, formatSpotDelta, formatSpotPrice } from '../api/marketApi';
import { formatWeatherTemp } from '../api/newsApi';
import { searchLocations } from '../briefing/briefingUtils';
import {
  disconnectGoogle,
  findUpNextEvent,
  type HubCalendarEvent,
  startGoogleConnect,
} from '../hub/hubApi';
import { WAITING_ID } from '../messenger/board/waiting';
import { matchOpenMessages, openRequest } from '../messenger/openRequest';
import { hasMark } from '../messenger/signOutRequest';
import { loadQuickAdd } from '../notebook/editor/quickAddLoader';
import { focusPage } from '../notebook/pageFocus';
import { useScenarios } from '../scenarios/scenariosStore';
import { accountScope, GUEST_SCOPE } from '../state/accountScope';
import type { AppearanceMode } from '../state/appearanceBridge';
import { useAuth } from '../state/authStore';
import { useBoard } from '../state/boardStore';
import { DEFAULT_SATELLITES, loadSatellites, saveSatellites } from '../state/satellitesStore';
import { STORAGE_KEYS, workspaceStorage } from '../state/storage';
import { createTaskActions } from '../tasks/taskActions';
import { tasksStoreFor, useTasks } from '../tasks/tasksStore';
import { Icon } from '../ui/Icon';
import { ServiceLogo } from '../ui/ServiceLogo';
import { showToast } from '../ui/Toast';
import { GlanceMessageExtras } from './GlanceCards';
import { GlanceDictationPanel } from './GlanceDictationPanel';
import { GlanceMemoryPanel } from './GlanceMemoryPanel';
import { GlanceRail } from './GlanceRail';
import { GlanceToolsPanel, type GlanceToolsSubTab } from './GlanceToolsPanel';
import {
  applyDirectUserActions,
  applyModelActions,
  applyUndoEntry,
  executeApprovedProposal,
  type GlanceActionHandlers,
} from './glanceActions';
import {
  approveExternalProposal,
  cancelExternalProposal,
  configureLocalGemini,
  editExternalProposal,
  fetchCloudGlanceMemory,
  type GlanceAttachmentInput,
  type GlanceRelayStatus,
  type GoogleIntegrationStatus,
  INITIAL_GOOGLE_STATUS,
  INITIAL_RELAY_STATUS,
  probeGlanceRelay,
  probeGoogleIntegration,
  pushCloudGlanceMemory,
  streamGlanceChat,
} from './glanceApi';
import {
  type GlanceAppLaunchMode,
  getGlanceAppById,
  launchGlanceApp,
  matchGlanceApp,
} from './glanceApps';
import {
  DICTATION_TOOLS,
  dictationCommand,
  dictationContext,
  isDictationTool,
  runDictationTool,
  type SavedDictation,
} from './glanceDictation';
import { matchHubSlashCommand, runGlanceHubCommand } from './glanceHubCommands';
import {
  buildGlanceContextPacket,
  buildOfflineChiefOfStaffBrief,
  clearHubSnapshotCache,
  type GlanceContextWatchSummary,
  type GlanceHubSnapshot,
  hydrateHubSnapshot,
  MAX_LIVE_CONTEXT_BYTES,
  promptNeedsHubContext,
} from './glanceHubEngine';
import { formatShortDateTime } from './glanceIcs';
import {
  composeLocalBriefing,
  firstName,
  GLANCE_SLASH_COMMANDS,
  greetingWord,
  matchOrbitEntry,
  matchSatelliteLink,
  runGlanceLocalBrain,
} from './glanceLocalBrain';
import { buildMeetingPrepDossier } from './glanceMeetingPrep';
import { useGlanceMotion } from './glanceMotion';
import {
  computeProactiveHint,
  detectPatternAnomalies,
  isQuietHoursNow,
  recommendSatellite,
  recordChatInteraction,
  recordQueryInterest,
  recordSessionStart,
  summarizePatterns,
  todayDateKey,
  updateMetricBaselines,
} from './glancePatterns';
import {
  hasNewerPrefs,
  loadGlanceWithPrefs,
  stampPrefs,
  syncedPrefsChanged,
  withStoredPrefs,
} from './glancePrefs';
import {
  flashGlanceMood,
  setGlancePresence,
  subscribeGlancePtt,
  useGlancePresence,
} from './glancePresence';
import {
  primeGlanceSpeech,
  type SpeechPhase,
  setActiveGlanceVolume,
  speakGlanceText,
  stopGlanceSpeech,
} from './glanceSpeech';
import {
  createGlanceThread,
  defaultGlancePatterns,
  downloadThreadMarkdown,
  exportThreadMarkdown,
  type GlanceDraft,
  type GlanceExternalProposal,
  type GlanceFactCategory,
  type GlanceMessage,
  type GlancePersistedStore,
  type GlancePrefs,
  type GlanceRoutine,
  type GlanceTask,
  loadGlanceStore,
  makeGlanceId,
  normalizeGlanceStore,
  saveGlanceStore,
} from './glanceStore';
import {
  type DictationKind,
  type HubSurfaceScreen,
  requestHubSurfaceTab,
  useGlanceHubSurface,
} from './glanceSurfaceContext';
import { buildCloudMemoryPayload, mergeCloudMemoryIntoStore } from './glanceSync';
import { createGlanceTaskPort } from './glanceTaskPort';
import {
  cloudTasks,
  commandsForEdit,
  glanceView,
  isGlanceTask,
  makeGlanceTaskId,
} from './glanceTasks';
import type { GeminiDictationHandle, GeminiLiveSessionHandle, LiveVoiceState } from './glanceVoice';
import { SafeMarkdown } from './safeMarkdown';
import './glance-workspace.css';

export interface GlanceDrawerProps {
  readonly open: boolean;
  readonly initialCommand?: string | null;
  readonly onConsumeInitialCommand?: () => void;
  readonly onClose: () => void;
  readonly appearance: AppearanceMode;
  readonly onToggleAppearance: () => void;
  readonly onNavigateHub?: () => void;
  readonly onSearchBoard?: (query: string) => void;
}

import type { GlanceWearablePanelProps } from './wearable/GlanceWearablePanel';
import { isWearableEnabled } from './wearable/wearableEnabled';

type GlanceView = 'chat' | 'tools' | 'memory' | 'threads' | 'wearable';

interface SpeechRecognitionResultLike {
  readonly isFinal?: boolean;
  readonly 0?: { readonly transcript: string };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<SpeechRecognitionResultLike> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as Record<string, unknown>;
  const ctor = win['SpeechRecognition'] ?? win['webkitSpeechRecognition'];
  return typeof ctor === 'function' ? (ctor as new () => SpeechRecognitionLike) : null;
}

/** Where a task or a note is typed on the Hub tab behind Glance. */
function focusTypedEntry(kind: DictationKind): void {
  requestAnimationFrame(() => {
    const tab = document.querySelector(kind === 'task' ? '.df-tasks' : '.df-notebook');
    const field = tab?.querySelector<HTMLElement>(
      kind === 'task' ? '.df-tasks__quick-add input' : '.df-notebook__new',
    );
    field?.focus();
  });
}

function formatAvatarTimer(endsAt: number, now: number): string {
  const rem = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const m = Math.floor(rem / 60);
  const s = rem % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Glance AI Assistant — Alpha-first draggable speech bubble anchored to the Glance companion
 * in the Orbit panel, expanding strictly into the Orbit panel (never covering the reading panel),
 * with full Glance 2.0 Chief-of-Staff security gates, Live Context Rail, local conversational
 * brain, voice suite, usage patterns, and inline integrations.
 */
export function GlanceDrawer({
  open,
  initialCommand,
  onConsumeInitialCommand,
  onClose,
  appearance,
  onToggleAppearance,
  onNavigateHub,
  onSearchBoard,
}: GlanceDrawerProps): JSX.Element | null {
  const { getAccessToken, account, hasLiveSession } = useAuth();
  const {
    state: boardState,
    entries: boardEntries,
    focusedEntry: boardFocus,
    hubSignals,
    weather,
    focusWatch,
    stepFocus,
    refreshFeeds,
    toggleBookmark,
    addWatch,
    setLocale,
    updateTuning,
  } = useBoard();
  // What the board knows about messages is no part of what Glance may send to a provider.
  const entries = useMemo(
    () => boardEntries.filter((e) => e.watch.id !== WAITING_ID),
    [boardEntries],
  );
  const focusedEntry = boardFocus?.watch.id === WAITING_ID ? null : boardFocus;
  const dispatch = useDispatch();
  const dispatchUnknown = useDispatchUnknown();
  const { state: scenarioState, toggleScenario, filterEntries } = useScenarios();
  const presence = useGlancePresence();
  const hubSurface = useGlanceHubSurface();
  const hubSurfaceRef = useRef(hubSurface);
  hubSurfaceRef.current = hubSurface;

  const [store, setStore] = useState<GlancePersistedStore>(() => {
    const loaded = loadGlanceWithPrefs();
    return {
      ...loaded,
      patterns: recordSessionStart(loaded.patterns, loaded.prefs.tracking),
    };
  });
  const [view, setView] = useState<GlanceView>('chat');
  const viewRef = useRef(view);
  viewRef.current = view;
  const [WearablePanel, setWearablePanel] =
    useState<ComponentType<GlanceWearablePanelProps> | null>(null);

  useEffect(() => {
    if (view !== 'wearable' || WearablePanel !== null) return;
    let active = true;
    void import('./wearable/GlanceWearablePanel').then((m) => {
      if (active) setWearablePanel(() => m.GlanceWearablePanel);
    });
    return () => {
      active = false;
    };
  }, [view, WearablePanel]);
  const [toolsSubTab, setToolsSubTab] = useState<GlanceToolsSubTab>('overview');
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [listening, setListening] = useState(false);
  const [speech, setSpeech] = useState<{
    readonly key: string | null;
    readonly phase: SpeechPhase;
  } | null>(null);
  const speaking = speech?.phase === 'speaking';
  const [interimText, setInterimText] = useState('');
  const [relay, setRelay] = useState<GlanceRelayStatus>(INITIAL_RELAY_STATUS);
  const [google, setGoogle] = useState<GoogleIntegrationStatus>(INITIAL_GOOGLE_STATUS);
  const [threadSearch, setThreadSearch] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [hubSnapshot, setHubSnapshot] = useState<GlanceHubSnapshot | null>(null);
  const [railLoading, setRailLoading] = useState(false);
  const [attachments, setAttachments] = useState<readonly GlanceAttachmentInput[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [cmdIndex, setCmdIndex] = useState(0);
  const [liveState, setLiveState] = useState<LiveVoiceState>('closed');
  const [liveMuted, setLiveMuted] = useState(false);
  const [liveLevel, setLiveLevel] = useState(0);
  const [liveUserCaption, setLiveUserCaption] = useState('');
  const [liveModelCaption, setLiveModelCaption] = useState('');
  const [liveTurns, setLiveTurns] = useState<
    readonly { readonly userText: string; readonly modelText: string }[]
  >([]);
  const [dictating, setDictating] = useState<DictationKind | null>(null);
  const [dictated, setDictated] = useState<readonly SavedDictation[]>([]);
  const [syncStatus, setSyncStatus] = useState<string>('Idle');
  const [satellites, setSatellites] = useState(() => loadSatellites());

  const abortRef = useRef<AbortController | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const wakeRecRef = useRef<SpeechRecognitionLike | null>(null);
  const wearableStopRef = useRef<(() => void) | null>(null);
  /** Counts up when the microphone is taken away, so that one still starting does not stay open. */
  const micRef = useRef(0);
  const dictationRef = useRef<GeminiDictationHandle | null>(null);
  const liveRef = useRef<GeminiLiveSessionHandle | null>(null);
  /** The press that is starting Live, or keeps it going. Null once it was hung up. */
  const liveAttemptRef = useRef<symbol | null>(null);
  const saveFailedRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const bubbleRef = useRef<HTMLElement | null>(null);
  const headRef = useRef<HTMLElement | null>(null);
  const isExpandedRef = useRef(false);
  const dragOffsetRef = useRef(dragOffset);
  dragOffsetRef.current = dragOffset;
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null>(null);
  const firedTimersRef = useRef<Set<string>>(new Set());
  const autoSwitchedHourRef = useRef<number>(-1);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cloudRevRef = useRef<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const storeRef = useRef<GlancePersistedStore>(store);
  storeRef.current = store;

  // Shared Hub Tasks store integration
  const taskScope = accountScope(account);
  const { status: tasksStatus, tasks: taskRecords } = useTasks(taskScope);
  const tasks = useMemo(() => glanceView(taskRecords), [taskRecords]);
  const tasksRef = useRef({ status: tasksStatus, records: taskRecords, view: tasks });
  tasksRef.current = { status: tasksStatus, records: taskRecords, view: tasks };
  const taskActions = useMemo(() => createTaskActions(tasksStoreFor(taskScope)), [taskScope]);
  const taskPort = useMemo(
    () =>
      createGlanceTaskPort({
        client: contentClient(),
        store: tasksStoreFor(taskScope),
        legacy: () =>
          (workspaceStorage.getAccountId() === null) === (taskScope === GUEST_SCOPE)
            ? loadGlanceStore().tasks
            : null,
        loadParser: loadQuickAdd,
      }),
    [taskScope],
  );
  useEffect(() => {
    void taskPort.read().catch(() => {});
  }, [taskPort]);

  const assistantTasks = useCallback(async (): Promise<readonly GlanceTask[]> => {
    try {
      return glanceView((await taskPort.read()).filter(isGlanceTask));
    } catch {
      return tasksRef.current.view.filter(isGlanceTask);
    }
  }, [taskPort]);

  const dirtyProposalIdsRef = useRef<Set<string>>(new Set());
  const generationRef = useRef(0);
  const accountKeyRef = useRef<string>(
    workspaceStorage.getAccountId() ?? (account.email || 'local'),
  );
  const startVoiceListeningRef = useRef<(() => Promise<void>) | null>(null);

  const privacyActive = boardState.tuning.privacy;
  const motion = useGlanceMotion(open, boardState.tuning.stillMotion);
  const quietNow = useMemo(() => isQuietHoursNow(store.prefs, nowTick), [nowTick, store.prefs]);

  /** Ends Glance Live, dictation and speech. Words that were already heard are not sent. */
  const releaseAudio = useCallback((): void => {
    micRef.current += 1;
    const rec = recRef.current;
    recRef.current = null;
    if (rec !== null) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.abort();
    }
    dictationRef.current?.cancel();
    dictationRef.current = null;
    liveAttemptRef.current = null;
    liveRef.current?.stop();
    liveRef.current = null;
    stopGlanceSpeech();
    setListening(false);
    setSpeech(null);
    setInterimText('');
    setLiveState('closed');
    setLiveLevel(0);
  }, []);

  const cancelInFlight = useCallback((): void => {
    generationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    wearableStopRef.current?.();
    releaseAudio();
    setStreaming(false);
  }, [releaseAudio]);

  // Voice & glasses has its own microphone. An answer still being written goes on, silently.
  useEffect(() => {
    if (view === 'wearable') releaseAudio();
  }, [releaseAudio, view]);

  const effectiveLang = useCallback((): string => {
    const l = storeRef.current.prefs.lang;
    return l && l !== 'auto'
      ? l
      : typeof navigator !== 'undefined'
        ? navigator.language || 'en-US'
        : 'en-US';
  }, []);

  const setWearableStop = useCallback((stop: (() => void) | null): void => {
    wearableStopRef.current = stop;
  }, []);

  /** `force`: somebody pressed for it, so say why when nothing can be heard. */
  const speakReply = useCallback(
    (
      text: string,
      allowFollowUp = false,
      force = false,
      key: string | null = null,
      onDeviceOnly = false,
    ): void => {
      const s = storeRef.current;
      if (boardState.tuning.privacy) return;
      if (!force && (isQuietHoursNow(s.prefs) || viewRef.current === 'wearable')) return;
      if (s.prefs.volume <= 0) {
        if (force) showToast('The volume of Glance is at zero. Turn it up to hear this.');
        return;
      }
      void speakGlanceText({
        text,
        voice: s.prefs.ttsVoice,
        voiceEngine: s.prefs.voiceEngine,
        browserVoiceName: s.prefs.voiceName,
        lang: effectiveLang(),
        persona: s.prefs.persona,
        volume: s.prefs.volume,
        relayTtsEnabled: relay.ttsEnabled,
        privacyCurtain: boardState.tuning.privacy,
        accessToken: getAccessToken(),
        onDeviceOnly,
        onPhase: (phase) => setSpeech({ key, phase }),
      }).then((outcome) => {
        if (outcome === 'stopped') return; // Whatever stopped it has already said so.
        setSpeech(null);
        if (outcome === 'failed') {
          showToast('This could not be read aloud. Check the sound settings of your browser.');
          return;
        }
        if (
          allowFollowUp &&
          storeRef.current.prefs.handsFree &&
          !boardState.tuning.privacy &&
          !isQuietHoursNow(storeRef.current.prefs)
        ) {
          setTimeout(() => {
            void startVoiceListeningRef.current?.();
          }, 260);
        }
      });
    },
    [boardState.tuning.privacy, effectiveLang, getAccessToken, relay.ttsEnabled],
  );

  const writeStore = useCallback((next: GlancePersistedStore): void => {
    const failed = !saveGlanceStore(next);
    if (failed && !saveFailedRef.current) {
      showToast('Glance could not save this on your device. Its browser storage may be full.');
    }
    saveFailedRef.current = failed;
  }, []);

  const syncCloud = useCallback(
    async (mode: 'pull' | 'push'): Promise<void> => {
      const token = getAccessToken();
      if (!token || !storeRef.current.prefs.syncEnabled) return;
      const myAcct = accountKeyRef.current;
      setSyncStatus('Syncing…');

      let ahead = false;
      const merge = async (memory: Record<string, unknown>): Promise<boolean> => {
        const remote = normalizeGlanceStore(memory);
        await taskPort.applyRemote(remote.tasks, remote.tombstones);
        if (accountKeyRef.current !== myAcct) return false;
        const local = storeRef.current;
        const merged = { ...mergeCloudMemoryIntoStore(local, memory), tasks: local.tasks };
        storeRef.current = merged;
        setStore(merged);
        writeStore(merged);
        ahead = hasNewerPrefs(local, remote);
        return true;
      };
      const build = async (): Promise<ReturnType<typeof buildCloudMemoryPayload>> => {
        const own = cloudTasks(await taskPort.read());
        const local = storeRef.current;
        return buildCloudMemoryPayload({
          ...local,
          tasks: own.tasks,
          tombstones: { ...local.tombstones, ...own.tombstones },
        });
      };

      // Never write over a copy this device has not seen.
      if (mode === 'pull' || cloudRevRef.current === null) {
        const fetched = await fetchCloudGlanceMemory(token);
        if (accountKeyRef.current !== myAcct) return;
        if (!fetched.ok) {
          setSyncStatus('Offline');
          return;
        }
        if (fetched.memory && !(await merge(fetched.memory))) return;
        if (!fetched.memory) ahead = Object.keys(storeRef.current.prefsAt).length > 0;
        cloudRevRef.current = fetched.revision;
        setSyncStatus('Synced');
        if (mode === 'pull' && !ahead) return;
      }

      const built = await build();
      if (accountKeyRef.current !== myAcct) return;
      if (!built.ok) {
        setSyncStatus(built.error);
        showToast(built.error);
        return;
      }
      const pushed = await pushCloudGlanceMemory({
        accessToken: token,
        memory: built.payload as unknown as Record<string, unknown>,
        expectedRevision: cloudRevRef.current,
      });
      if (accountKeyRef.current !== myAcct) return;
      if (pushed.ok) {
        cloudRevRef.current = pushed.revision;
        setSyncStatus('Synced');
        return;
      }
      if (pushed.conflict) {
        if (pushed.memory && !(await merge(pushed.memory))) return;
        cloudRevRef.current = pushed.revision;
        const retryBuilt = await build();
        if (accountKeyRef.current !== myAcct) return;
        if (!retryBuilt.ok) {
          setSyncStatus(retryBuilt.error);
          return;
        }
        const retry = await pushCloudGlanceMemory({
          accessToken: token,
          memory: retryBuilt.payload as unknown as Record<string, unknown>,
          expectedRevision: pushed.revision,
        });
        if (accountKeyRef.current !== myAcct) return;
        if (retry.ok) {
          cloudRevRef.current = retry.revision;
          setSyncStatus('Synced (merged)');
        } else {
          setSyncStatus('Sync conflict — retry later');
        }
        return;
      }
      setSyncStatus(pushed.error);
    },
    [getAccessToken, taskPort, writeStore],
  );

  const runCloudSync = useCallback(
    async (mode: 'pull' | 'push'): Promise<void> => {
      const acct = accountKeyRef.current;
      try {
        await syncCloud(mode);
      } catch {
        if (accountKeyRef.current === acct) setSyncStatus('Storage unavailable — nothing was sent');
      }
    },
    [syncCloud],
  );

  const scheduleCloudPush = useCallback((): void => {
    if (!getAccessToken() || !storeRef.current.prefs.syncEnabled) return;
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      syncTimerRef.current = null;
      void runCloudSync('push');
    }, 1500);
  }, [getAccessToken, runCloudSync]);

  /** Glance is closing: send now what was waiting to be sent. */
  const flushCloudPush = useCallback((): void => {
    if (syncTimerRef.current === null) return;
    clearTimeout(syncTimerRef.current);
    syncTimerRef.current = null;
    void runCloudSync('push');
  }, [runCloudSync]);

  const saveTaskEdits = useCallback(
    async (before: readonly GlanceTask[], after: readonly GlanceTask[]): Promise<void> => {
      const { records } = tasksRef.current;
      try {
        const parse = await loadQuickAdd();
        for (const command of commandsForEdit(before, after, records, Date.now(), parse)) {
          const deletes = command.op === 'patch' && command.patch.deletedAt !== undefined;
          const reason = 'Its subtasks were deleted too, if it had any';
          await taskActions.perform(
            command,
            deletes ? { text: 'Task deleted', reason } : undefined,
          );
        }
      } catch {
        showToast('That task change was not saved. Try again.');
      }
    },
    [taskActions],
  );

  const commit = useCallback(
    (
      updater: (prev: GlancePersistedStore) => GlancePersistedStore,
      opts?: {
        readonly sync?: boolean;
        readonly assistant?: boolean;
      },
    ): void => {
      const prev = storeRef.current;
      const { view: currentTasks } = tasksRef.current;
      const before = opts?.assistant ? currentTasks.filter(isGlanceTask) : currentTasks;
      const edited = updater({ ...prev, tasks: before });
      const next = stampPrefs(prev, { ...edited, tasks: prev.tasks });
      storeRef.current = next;
      setStore(next);
      writeStore(next);
      if (edited.tasks !== before) void saveTaskEdits(before, edited.tasks);
      if (opts?.sync || syncedPrefsChanged(prev, next)) scheduleCloudPush();
    },
    [saveTaskEdits, scheduleCloudPush, writeStore],
  );

  const rehydrate = useCallback((): void => {
    const loaded = loadGlanceWithPrefs();
    storeRef.current = loaded;
    setStore(loaded);
  }, []);

  // Account-scoped rehydration & generation fencing
  const currentAccountKey = workspaceStorage.getAccountId() ?? (account.email || 'local');
  useEffect(() => {
    if (accountKeyRef.current !== currentAccountKey) {
      accountKeyRef.current = currentAccountKey;
      cancelInFlight();
      clearHubSnapshotCache();
      cloudRevRef.current = null;
      setHubSnapshot(null);
      setAttachments([]);
      dirtyProposalIdsRef.current.clear();
      setGoogle(INITIAL_GOOGLE_STATUS);
      rehydrate();
    }
  }, [cancelInFlight, currentAccountKey, rehydrate]);

  useEffect(() => {
    return workspaceStorage.subscribe((ev) => {
      if (ev.key === null) {
        const nextKey = ev.accountId ?? 'local';
        if (nextKey !== accountKeyRef.current) {
          accountKeyRef.current = nextKey;
          cancelInFlight();
          clearHubSnapshotCache();
          cloudRevRef.current = null;
          setHubSnapshot(null);
          setAttachments([]);
          dirtyProposalIdsRef.current.clear();
          setGoogle(INITIAL_GOOGLE_STATUS);
          rehydrate();
        }
      }
    });
  }, [cancelInFlight, rehydrate]);

  // A choice made in another tab must not be undone by this one.
  useEffect(() => {
    const onStorage = (ev: StorageEvent): void => {
      if (ev.key !== workspaceStorage.key(STORAGE_KEYS.glance)) return;
      const next = withStoredPrefs(storeRef.current);
      storeRef.current = next;
      setStore(next);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Closed from outside, such as with the G key: hang up, and send what was waiting.
  const leaveRef = useRef((): void => {});
  leaveRef.current = () => {
    flushCloudPush();
    cancelInFlight();
  };
  useEffect(() => () => leaveRef.current(), []);

  // Privacy Curtain hard kill
  useEffect(() => {
    if (privacyActive) {
      cancelInFlight();
      setHubSnapshot(null);
      setAttachments([]);
    }
  }, [cancelInFlight, privacyActive]);

  // Pull & merge encrypted cloud memory on open when signed in
  useEffect(() => {
    // `hasLiveSession`: Glance may have been opened before the sign-in was restored.
    if (open && hasLiveSession && store.prefs.syncEnabled && cloudRevRef.current === null) {
      void runCloudSync('pull');
    }
  }, [hasLiveSession, open, runCloudSync, store.prefs.syncEnabled]);

  // Handle Google OAuth return flag
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (
      window.location.hash.includes('google=ok') ||
      window.location.search.includes('google=ok')
    ) {
      void probeGoogleIntegration(getAccessToken()).then((st) => {
        setGoogle(st);
        if (st.connected) showToast('Google Calendar & Gmail connected to Glance!');
      });
    }
  }, [getAccessToken]);

  const refreshRailSnapshot = useCallback(
    async (force = false): Promise<GlanceHubSnapshot | null> => {
      if (boardState.tuning.privacy) return null;
      const myAcct = accountKeyRef.current;
      setRailLoading(true);
      const snap = await hydrateHubSnapshot({
        accountKey: myAcct,
        accessToken: getAccessToken(),
        forceRefresh: force,
      });
      if (accountKeyRef.current !== myAcct || boardState.tuning.privacy) {
        setRailLoading(false);
        return null;
      }
      setHubSnapshot(snap);
      setRailLoading(false);
      return snap;
    },
    [boardState.tuning.privacy, getAccessToken],
  );

  const handleVolumeChange = useCallback(
    (nextVol: number): void => {
      const clamped = Math.max(0, Math.min(1, Math.round(nextVol * 100) / 100));
      setActiveGlanceVolume(clamped);
      liveRef.current?.setVolume(clamped);
      if (clamped <= 0) {
        stopGlanceSpeech();
        setSpeech(null);
      }
      commit(
        (prev) => ({
          ...prev,
          prefs: {
            ...prev.prefs,
            volume: clamped,
            ...(clamped > 0 && !prev.prefs.autoSpeak ? { autoSpeak: true } : {}),
          },
        }),
        { sync: true },
      );
    },
    [commit],
  );

  const isExpanded = store.prefs.expanded;
  isExpandedRef.current = isExpanded;
  const toggleLayoutMode = useCallback((): void => {
    setDragOffset({ x: 0, y: 0 });
    commit((prev) => {
      const nextExpanded = !prev.prefs.expanded;
      return {
        ...prev,
        prefs: {
          ...prev.prefs,
          expanded: nextExpanded,
          docked: nextExpanded,
          layoutMode: nextExpanded ? 'expanded' : 'bubble',
        },
      };
    });
  }, [commit]);

  useEffect(() => {
    if (open && isExpanded && store.prefs.showContextRail && !privacyActive) {
      void refreshRailSnapshot(false);
    }
  }, [isExpanded, open, privacyActive, refreshRailSnapshot, store.prefs.showContextRail]);

  // Wall-clock timer tick, timer completion notifications & freshness
  const hasActiveTimers = store.timers.length > 0;
  useEffect(() => {
    if (!open && !hasActiveTimers) return;
    const id = setInterval(
      () => {
        const now = Date.now();
        setNowTick(now);
        for (const tm of storeRef.current.timers) {
          if (tm.endsAt <= now && !firedTimersRef.current.has(tm.id)) {
            firedTimersRef.current.add(tm.id);
            showToast(`Timer done: ${tm.label}`);
            if (
              typeof Notification !== 'undefined' &&
              Notification.permission === 'granted' &&
              !boardState.tuning.privacy &&
              !isQuietHoursNow(storeRef.current.prefs, now)
            ) {
              try {
                new Notification('Glance Timer Done', {
                  body: tm.label,
                  icon: '/alpha/media/glance-avatar-128.webp',
                });
              } catch {
                // ignore notification errors
              }
            }
          }
        }
      },
      hasActiveTimers ? 1000 : 15_000,
    );
    return () => clearInterval(id);
  }, [boardState.tuning.privacy, hasActiveTimers, open]);

  // Update weather baseline when temperature arrives
  useEffect(() => {
    if (weather.temp === null || !storeRef.current.prefs.tracking) return;
    commit((prev) => ({
      ...prev,
      patterns: updateMetricBaselines(prev.patterns, weather.temp, {}),
    }));
  }, [commit, weather.temp]);

  useEffect(() => {
    if (!open) return;
    if (!relay.checked) void probeGlanceRelay().then(setRelay);
    if (!google.checked) void probeGoogleIntegration(getAccessToken()).then(setGoogle);
  }, [getAccessToken, google.checked, open, relay.checked]);

  const activeThread = useMemo(
    () => store.threads.find((t) => t.id === store.activeThreadId) ?? store.threads[0],
    [store.activeThreadId, store.threads],
  );

  const scopedEntries = useMemo(() => filterEntries(entries), [entries, filterEntries]);

  const orbitNameMap = useMemo(() => {
    const m: Record<string, string> = {};
    for (const e of entries) m[e.watch.id] = e.watch.name;
    return m;
  }, [entries]);

  const patternSummary = useMemo(
    () => summarizePatterns(store.patterns, orbitNameMap, nowTick),
    [nowTick, orbitNameMap, store.patterns],
  );

  const anomalies = useMemo(
    () =>
      detectPatternAnomalies({
        patterns: store.patterns,
        temp: weather.temp,
        unitSymbol: weather.unitSymbol,
        condition: weather.condition,
        privacyCurtain: privacyActive,
      }),
    [privacyActive, store.patterns, weather.condition, weather.temp, weather.unitSymbol],
  );

  const recommendedSite = useMemo(() => {
    const pinned = new Set(satellites.map((s) => s.name.toLowerCase()));
    return recommendSatellite(store.patterns, DEFAULT_SATELLITES, pinned);
  }, [satellites, store.patterns]);

  // Auto-switch scenario by learned routine (once per hour when opted in)
  useEffect(() => {
    if (!store.prefs.autoSwitchRoutine || privacyActive) return;
    const h = new Date(nowTick).getHours();
    if (autoSwitchedHourRef.current === h) return;
    const sug = patternSummary.suggestedScenario;
    if (sug && !scenarioState.active.includes(sug)) {
      autoSwitchedHourRef.current = h;
      toggleScenario(sug);
      showToast(`Glance switched to ${sug[0]!.toUpperCase()}${sug.slice(1)} based on your routine`);
    }
  }, [
    nowTick,
    patternSummary.suggestedScenario,
    privacyActive,
    scenarioState.active,
    store.prefs.autoSwitchRoutine,
    toggleScenario,
  ]);

  // Publish live state, mood, layout & proactive hints to GlanceLauncher
  useEffect(() => {
    const avatarState =
      liveState !== 'closed'
        ? 'live'
        : listening
          ? 'listening'
          : streaming
            ? 'thinking'
            : speaking
              ? 'speaking'
              : 'idle';
    const nextTimer = store.timers
      .filter((tm) => tm.endsAt > nowTick)
      .sort((a, b) => a.endsAt - b.endsAt)[0];
    const hint = computeProactiveHint({
      patterns: store.patterns,
      tasks,
      anomalies,
      activeScenario: scenarioState.active[0] ?? 'all',
      privacyCurtain: privacyActive,
      quietNow,
      nowMs: nowTick,
    });
    const mood = privacyActive
      ? 'shield'
      : anomalies.length > 0
        ? 'alert'
        : quietNow
          ? 'sleepy'
          : 'neutral';
    setGlancePresence({
      state: avatarState,
      mood,
      expanded: isExpanded,
      timerText: nextTimer ? formatAvatarTimer(nextTimer.endsAt, nowTick) : null,
      hint,
      badge: !open && hint !== null,
    });
  }, [
    anomalies,
    isExpanded,
    listening,
    liveState,
    nowTick,
    open,
    privacyActive,
    quietNow,
    scenarioState.active,
    speaking,
    store.patterns,
    store.timers,
    streaming,
    tasks,
  ]);

  const watchSummaries = useMemo<readonly GlanceContextWatchSummary[]>(
    () =>
      scopedEntries.slice(0, 6).map((e) => ({
        name: e.watch.name,
        kind: e.watch.kind,
        tier: e.rankItem.tier,
        headline: e.leadStory?.headline ?? e.rankItem.whySummary,
      })),
    [scopedEntries],
  );

  const weatherSummary = useMemo(
    () =>
      weather.temp !== null
        ? `${formatWeatherTemp(weather)}, ${weather.condition}`
        : weather.condition,
    [weather],
  );

  const appendMessages = useCallback(
    (newMessages: readonly GlanceMessage[], titleHint?: string): void => {
      commit((prev) => {
        const threads = prev.threads.map((th) => {
          if (th.id !== prev.activeThreadId) return th;
          const nextTitle =
            (th.title === 'Current chat' || th.title === 'New chat') && titleHint
              ? titleHint.slice(0, 48)
              : th.title;
          return {
            ...th,
            title: nextTitle,
            updatedAt: Date.now(),
            messages: [...th.messages, ...newMessages].slice(-60),
          };
        });
        return { ...prev, threads };
      });
    },
    [commit],
  );

  const patchAssistantMessage = useCallback(
    (msgId: string, patch: Partial<GlanceMessage>): void => {
      commit((prev) => ({
        ...prev,
        threads: prev.threads.map((th) => {
          if (th.id !== prev.activeThreadId) return th;
          return {
            ...th,
            updatedAt: Date.now(),
            messages: th.messages.map((m) => (m.id === msgId ? { ...m, ...patch } : m)),
          };
        }),
      }));
    },
    [commit],
  );

  const runRoutine = useCallback(
    (routine: GlanceRoutine): string => {
      for (const step of routine.steps) {
        if (step.type === 'switch_scenario' && step.target) {
          toggleScenario(step.target as 'personal' | 'work' | 'school' | 'all');
        } else if (step.type === 'set_preset' && step.target) {
          dispatchUnknown(`tune:preset-${step.target}`, { source: 'glance' });
        } else if (step.type === 'toggle_privacy' && !boardState.tuning.privacy) {
          dispatch('privacy:curtain', { source: 'glance' });
        } else if (step.type === 'set_appearance' && step.target && appearance !== step.target) {
          onToggleAppearance();
        } else if (step.type === 'toggle_ticker') {
          const enabled =
            step.target === 'on'
              ? true
              : step.target === 'off'
                ? false
                : !boardState.tuning.tickerEnabled;
          updateTuning({ tickerEnabled: enabled }, `Glance routine: ${routine.name}`);
        } else if (step.type === 'set_timer' && step.target) {
          const timerTarget = step.target;
          commit((prev) => {
            const res = applyDirectUserActions(prev, [{ type: 'set_timer', target: timerTarget }], {
              currentAppearance: appearance,
              onSwitchScenario: (t) => toggleScenario(t),
              onSetPreset: (t) => dispatchUnknown(`tune:preset-${t}`, { source: 'glance' }),
              onToggleAppearance,
              onRunRoutine: () => '',
            });
            return res.nextStore;
          });
        }
      }
      flashGlanceMood('happy', 1400);
      showToast(`Ran routine: ${routine.name}`);
      return `Ran **${routine.name}** (${routine.summary}).`;
    },
    [
      appearance,
      boardState.tuning.privacy,
      boardState.tuning.tickerEnabled,
      commit,
      dispatch,
      dispatchUnknown,
      onToggleAppearance,
      toggleScenario,
      updateTuning,
    ],
  );

  const handlePinSite = useCallback(
    (target: string): string | null => {
      const site = matchSatelliteLink(target, [...satellites, ...DEFAULT_SATELLITES]);
      if (!site) return null;
      const exists = satellites.some((s) => s.name.toLowerCase() === site.name.toLowerCase());
      if (!exists) {
        const next = [...satellites, site];
        saveSatellites(next);
        setSatellites(next);
      }
      showToast(`Pinned ${site.name} to satellites`);
      return site.name;
    },
    [satellites],
  );

  const handleOpenNotebookPage = useCallback(
    (pageId?: string): void => {
      if (pageId) {
        focusPage(pageId);
      } else {
        requestHubSurfaceTab('notebook');
      }
      onNavigateHub?.();
    },
    [onNavigateHub],
  );

  const handleSwitchHubTab = useCallback(
    (screen: HubSurfaceScreen): boolean => {
      const switched = requestHubSurfaceTab(screen);
      onNavigateHub?.();
      return switched;
    },
    [onNavigateHub],
  );

  const handleCreateNotebookPage = useCallback(
    (title: string, body: string): void => {
      if (boardState.tuning.privacy) {
        showToast('Notebook creation is paused while Privacy Curtain is active.');
        return;
      }
      void import('./glanceNotebookWrite')
        .then((mod) =>
          mod.createGlanceNotebookPage({
            scope: taskScope,
            title,
            body,
            tags: ['glance'],
          }),
        )
        .then((created) => {
          showToast(`Saved to Notebook: ${created.title.slice(0, 36)}`, {
            action: {
              label: 'Open',
              onClick: () => {
                focusPage(created.id);
                onNavigateHub?.();
              },
            },
          });
        })
        .catch(() => {
          showToast('Could not save page to Hub Notebook. Saved in Glance Quick Notes.');
        });
    },
    [boardState.tuning.privacy, onNavigateHub, taskScope],
  );

  const actionHandlers = useMemo<GlanceActionHandlers>(
    () => ({
      currentAppearance: appearance,
      currentTickerEnabled: boardState.tuning.tickerEnabled,
      onSwitchScenario: (target) => toggleScenario(target),
      onSetPreset: (target) => dispatchUnknown(`tune:preset-${target}`, { source: 'glance' }),
      onToggleAppearance,
      onRunRoutine: runRoutine,
      onTogglePrivacy: () => dispatch('privacy:curtain', { source: 'glance' }),
      onToggleTicker: (mode) => {
        const next =
          mode === 'on' ? true : mode === 'off' ? false : !boardState.tuning.tickerEnabled;
        updateTuning({ tickerEnabled: next }, 'Glance ticker control');
      },
      onOpenOrbit: (target) => {
        const match = matchOrbitEntry(target, entries);
        if (!match) return null;
        focusWatch(match.watch.id);
        return match.watch.name;
      },
      onExploreCurrent: () => {
        const story = focusedEntry?.leadStory;
        if (story?.url && /^https?:\/\//i.test(story.url)) {
          window.open(story.url, '_blank', 'noopener,noreferrer');
          return { label: story.source || 'Open story', href: story.url };
        }
        return focusedEntry ? { label: focusedEntry.watch.name } : null;
      },
      onGoHome: () => dispatch('view:overview', { source: 'glance' }),
      onNextOrbit: () => stepFocus(1),
      onPrevOrbit: () => stepFocus(-1),
      onOpenApp: (rawTarget) => {
        const [rawName = '', rawMode = ''] = rawTarget.split('|').map((s) => s.trim());
        const app = getGlanceAppById(rawName) ?? matchGlanceApp(rawName)?.app ?? null;
        if (!app) return null;
        const requestedMode: GlanceAppLaunchMode =
          rawMode === 'web'
            ? 'web'
            : rawMode === 'desktop'
              ? 'desktop'
              : (storeRef.current.prefs.appLaunchPrefs[app.id] ??
                (app.desktopUri ? 'desktop' : 'web'));
        const res = launchGlanceApp(app, requestedMode);
        const pills: {
          label: string;
          href?: string;
          appId?: string;
          appMode?: GlanceAppLaunchMode;
        }[] = [];
        if (app.desktopUri) {
          pills.push({
            label: res.mode === 'desktop' ? `${app.name} (Desktop)` : `Open ${app.name} Desktop`,
            appId: app.id,
            appMode: 'desktop',
          });
        }
        if (app.webUrl) {
          pills.push({
            label: res.mode === 'web' ? `${app.name} (Web)` : `Open ${app.name} Web`,
            href: app.webUrl,
          });
        }
        return pills;
      },
      onOpenSite: (target) => {
        const site = matchSatelliteLink(target, [...satellites, ...DEFAULT_SATELLITES]);
        if (site) {
          window.open(site.url, '_blank', 'noopener,noreferrer');
          return { label: site.name, href: site.url };
        }
        const appHit = matchGlanceApp(target);
        if (appHit?.app.webUrl) {
          window.open(appHit.app.webUrl, '_blank', 'noopener,noreferrer');
          return { label: `${appHit.app.name} (Web)`, href: appHit.app.webUrl };
        }
        return null;
      },
      onPinSite: handlePinSite,
      onCreateWatch: (spec) => {
        const parts = spec.split('|').map((s) => s.trim());
        const name = parts[0]?.slice(0, 60);
        if (!name) return null;
        const kind = parts[1] || 'Custom';
        const rawMode = (parts[2] ?? '').toLowerCase();
        const mode = rawMode.includes('alert')
          ? 'Alert me'
          : rawMode.includes('daily') || rawMode.includes('brief')
            ? 'Daily brief'
            : 'Board only';
        addWatch(name, kind, mode);
        showToast(`Created watch: ${name}`);
        return name;
      },
      onRefresh: () => {
        void refreshFeeds();
        showToast('Refreshing live feeds…');
      },
      onOpenBrief: () => dispatch('brief:open', { source: 'glance' }),
      onOpenTune: () => dispatch('tune:open', { source: 'glance' }),
      onOpenInterests: () => dispatch('catalog:open', { source: 'glance' }),
      onOpenSatellites: () => dispatch('tune:open', { source: 'glance' }),
      onOpenScenarios: () => dispatch('scenarios:open', { source: 'glance' }),
      onOpenSaved: () => dispatch('view:saved', { source: 'glance' }),
      onOpenMarkets: () => {
        const m = matchOrbitEntry('markets', entries) ?? matchOrbitEntry('fintech', entries);
        if (m) focusWatch(m.watch.id);
      },
      onOpenSearch: (query) => {
        if (query && onSearchBoard) {
          onSearchBoard(query);
        } else {
          dispatch('search:open', { source: 'glance' });
        }
      },
      onOpenCityPicker: () => dispatch('location:open', { source: 'glance' }),
      onOpenAlerts: () => dispatch('tune:open', { source: 'glance' }),
      onOpenNewWatch: () => dispatch('view:watches', { source: 'glance' }),
      onOpenBoard: () => dispatch('stage:show-grid', { source: 'glance' }),
      onOpenAccount: () => dispatch('account:open', { source: 'glance' }),
      onSaveCurrent: () => {
        const story = focusedEntry?.leadStory;
        if (!story) return null;
        toggleBookmark(story);
        return `Bookmarked: ${story.headline.slice(0, 36)}`;
      },
      onMuteOrbit: (target) => {
        const match = matchOrbitEntry(target, entries);
        if (!match) return null;
        dispatch('topic:mute24h', { targetId: match.watch.id, source: 'glance' });
        return match.watch.name;
      },
      onSetCity: (city) => {
        void searchLocations(city).then((hits) => {
          const hit = hits[0];
          if (hit) {
            setLocale(hit);
            showToast(`Location updated to ${hit.name}`);
          } else {
            showToast(`Could not locate "${city}"`);
          }
        });
        return city;
      },
      onSetVoice: (enabled) => {
        if (!enabled) stopGlanceSpeech();
      },
      onSetVolume: (volume) => {
        setActiveGlanceVolume(volume);
        liveRef.current?.setVolume(volume);
        if (volume <= 0) {
          stopGlanceSpeech();
          setSpeech(null);
        }
      },
      onSyncGoogleCalendar: () => {
        void refreshRailSnapshot(true);
        showToast('Syncing Google Calendar…');
      },
      onCheckGmailInbox: () => {
        void refreshRailSnapshot(true);
      },
      onCreateNotebookPage: handleCreateNotebookPage,
      onSwitchHubTab: handleSwitchHubTab,
      onSwitchView: (nextView, nextToolsTab) => {
        setView(nextView);
        if (nextToolsTab) setToolsSubTab(nextToolsTab);
      },
    }),
    [
      addWatch,
      appearance,
      boardState.tuning.tickerEnabled,
      dispatch,
      dispatchUnknown,
      entries,
      focusWatch,
      focusedEntry,
      handleCreateNotebookPage,
      handlePinSite,
      handleSwitchHubTab,
      onSearchBoard,
      onToggleAppearance,
      refreshFeeds,
      refreshRailSnapshot,
      runRoutine,
      satellites,
      setLocale,
      stepFocus,
      toggleBookmark,
      toggleScenario,
      updateTuning,
    ],
  );

  // Proposal & Undo handlers (Glance 2.0 security invariants preserved verbatim)
  const handleApproveProposal = useCallback(
    (messageId: string, proposalId: string): void => {
      let feedback = '';
      commit(
        (prev) => {
          const th = prev.threads.find((t) => t.id === prev.activeThreadId);
          const msg = th?.messages.find((m) => m.id === messageId);
          const prop = msg?.proposals?.find((p) => p.id === proposalId);
          if (!prop || prop.status !== 'pending') return prev;
          const result = executeApprovedProposal(prev, prop, actionHandlers);
          feedback = result.feedback;
          return {
            ...result.nextStore,
            threads: result.nextStore.threads.map((t) =>
              t.id !== result.nextStore.activeThreadId
                ? t
                : {
                    ...t,
                    messages: t.messages.map((m) =>
                      m.id !== messageId || !m.proposals
                        ? m
                        : {
                            ...m,
                            proposals: m.proposals.map((p) =>
                              p.id === proposalId ? { ...p, status: 'approved' as const } : p,
                            ),
                          },
                    ),
                  },
            ),
          };
        },
        { assistant: true },
      );
      if (feedback) {
        flashGlanceMood('happy', 1200);
        showToast(feedback);
      }
    },
    [actionHandlers, commit],
  );

  const handleDismissProposal = useCallback(
    (messageId: string, proposalId: string): void => {
      commit((prev) => ({
        ...prev,
        threads: prev.threads.map((t) =>
          t.id !== prev.activeThreadId
            ? t
            : {
                ...t,
                messages: t.messages.map((m) =>
                  m.id !== messageId || !m.proposals
                    ? m
                    : {
                        ...m,
                        proposals: m.proposals.map((p) =>
                          p.id === proposalId ? { ...p, status: 'dismissed' as const } : p,
                        ),
                      },
                ),
              },
        ),
      }));
      showToast('Dismissed action');
    },
    [commit],
  );

  const updateExternalProposalInMessage = useCallback(
    (messageId: string, proposalId: string, next: GlanceExternalProposal): void => {
      commit((prev) => ({
        ...prev,
        threads: prev.threads.map((t) =>
          t.id !== prev.activeThreadId
            ? t
            : {
                ...t,
                messages: t.messages.map((m) =>
                  m.id !== messageId || !m.externalProposals
                    ? m
                    : {
                        ...m,
                        externalProposals: m.externalProposals.map((p) =>
                          p.id === proposalId ? next : p,
                        ),
                      },
                ),
              },
        ),
      }));
    },
    [commit],
  );

  const handleEditExternalProposal = useCallback(
    async (
      messageId: string,
      proposalId: string,
      version: number,
      payload: Record<string, unknown>,
    ): Promise<boolean> => {
      const res = await editExternalProposal({
        id: proposalId,
        version,
        payload,
        accessToken: getAccessToken(),
      });
      if (!res.ok) {
        showToast(res.error);
        return false;
      }
      updateExternalProposalInMessage(messageId, proposalId, res.proposal);
      showToast(`Saved revision v${res.proposal.version}`);
      return true;
    },
    [getAccessToken, updateExternalProposalInMessage],
  );

  const handleApproveExternalProposal = useCallback(
    async (messageId: string, proposalId: string, version: number): Promise<void> => {
      if (boardState.tuning.privacy) {
        showToast('Disable Privacy Curtain before executing external Hub writes.');
        return;
      }
      const currentMsg = activeThread?.messages.find((m) => m.id === messageId);
      const existing = currentMsg?.externalProposals?.find((p) => p.id === proposalId);
      if (existing) {
        updateExternalProposalInMessage(messageId, proposalId, {
          ...existing,
          status: 'executing',
        });
      }
      const res = await approveExternalProposal({
        id: proposalId,
        version,
        privacyCurtain: boardState.tuning.privacy,
        accessToken: getAccessToken(),
      });
      if (res.ok) {
        updateExternalProposalInMessage(messageId, proposalId, res.proposal);
        showToast(
          res.proposal.status === 'succeeded'
            ? (res.proposal.resultSummary ?? 'Executed external action')
            : (res.proposal.errorMessage ?? `Status: ${res.proposal.status}`),
        );
        if (res.proposal.status === 'succeeded') {
          flashGlanceMood('happy', 1400);
          void refreshRailSnapshot(true);
        }
        return;
      }
      if (res.proposal) {
        updateExternalProposalInMessage(messageId, proposalId, res.proposal);
      } else if (existing) {
        updateExternalProposalInMessage(messageId, proposalId, {
          ...existing,
          status: 'unknown',
          errorMessage: res.error,
        });
      }
      showToast(res.error);
    },
    [
      activeThread?.messages,
      boardState.tuning.privacy,
      getAccessToken,
      refreshRailSnapshot,
      updateExternalProposalInMessage,
    ],
  );

  const handleCancelExternalProposal = useCallback(
    async (messageId: string, proposalId: string): Promise<void> => {
      const res = await cancelExternalProposal({
        id: proposalId,
        accessToken: getAccessToken(),
      });
      if (!res.ok) {
        showToast(res.error);
        return;
      }
      dirtyProposalIdsRef.current.delete(proposalId);
      updateExternalProposalInMessage(messageId, proposalId, res.proposal);
      showToast('Cancelled proposal');
    },
    [getAccessToken, updateExternalProposalInMessage],
  );

  const handleDirtyProposalChange = useCallback((proposalId: string, dirty: boolean): void => {
    if (dirty) dirtyProposalIdsRef.current.add(proposalId);
    else dirtyProposalIdsRef.current.delete(proposalId);
  }, []);

  const hasPendingDispatchOrEdit = useCallback((): boolean => {
    if (dirtyProposalIdsRef.current.size > 0) return true;
    const msgs = activeThread?.messages ?? [];
    return msgs.some((m) => m.externalProposals?.some((p) => p.status === 'executing'));
  }, [activeThread?.messages]);

  const handleSafeDismiss = useCallback((): void => {
    if (hasPendingDispatchOrEdit()) {
      showToast('Finish or discard your proposal edit/dispatch before closing Glance.');
      return;
    }
    flushCloudPush();
    cancelInFlight();
    onClose();
  }, [cancelInFlight, flushCloudPush, hasPendingDispatchOrEdit, onClose]);

  const handleUndoEntry = useCallback(
    (messageId: string, undoId: string): void => {
      let feedback = '';
      commit(
        (prev) => {
          const th = prev.threads.find((t) => t.id === prev.activeThreadId);
          const msg = th?.messages.find((m) => m.id === messageId);
          const entry = msg?.undoEntries?.find((u) => u.id === undoId);
          if (!entry || entry.undone) return prev;
          const result = applyUndoEntry(prev, entry, actionHandlers);
          feedback = result.feedback;
          return {
            ...result.nextStore,
            threads: result.nextStore.threads.map((t) =>
              t.id !== result.nextStore.activeThreadId
                ? t
                : {
                    ...t,
                    messages: t.messages.map((m) =>
                      m.id !== messageId || !m.undoEntries
                        ? m
                        : {
                            ...m,
                            undoEntries: m.undoEntries.map((u) =>
                              u.id === undoId ? { ...u, undone: true } : u,
                            ),
                          },
                    ),
                  },
            ),
          };
        },
        { assistant: true },
      );
      if (feedback) showToast(feedback);
    },
    [actionHandlers, commit],
  );

  const handlePrepMeeting = useCallback(
    async (event: HubCalendarEvent): Promise<void> => {
      if (streaming) return;
      if (boardState.tuning.privacy) {
        showToast('Meeting Prep is disabled while Privacy Curtain is active.');
        return;
      }
      setView('chat');
      const myGen = ++generationRef.current;
      const myAccount = accountKeyRef.current;
      const isStale = (): boolean =>
        generationRef.current !== myGen || accountKeyRef.current !== myAccount;

      const userMsg: GlanceMessage = {
        id: makeGlanceId('u'),
        role: 'user',
        text: `Prep me for "${event.title}"`,
        timestamp: Date.now(),
      };
      const assistantId = makeGlanceId('a');
      appendMessages(
        [
          userMsg,
          {
            id: assistantId,
            role: 'assistant',
            text: '',
            timestamp: Date.now(),
          },
        ],
        `Prep: ${event.title}`,
      );

      setStreaming(true);
      const snap = hubSnapshot ?? (await refreshRailSnapshot(false));
      if (isStale()) return;

      const latestStore = storeRef.current;
      const ownTasks = await assistantTasks();
      if (isStale()) return;
      const prep = await buildMeetingPrepDossier({
        event,
        hubSnapshot: snap,
        tasks: ownTasks,
        waitingOn: latestStore.waitingOn,
        facts: latestStore.facts,
        accessToken: getAccessToken(),
      });
      if (isStale()) return;

      if (relay.enabled) {
        const controller = new AbortController();
        abortRef.current = controller;
        const streamed = await streamGlanceChat({
          message: `Build a crisp 60-second Chief-of-Staff Meeting Prep Dossier for "${event.title}" using ONLY the bounded context provided. Include: Context, Recent Threads, Open Commitments, and 3 Suggested Talking Points.`,
          history: [],
          context: prep.contextPacket,
          persona: latestStore.prefs.persona,
          lang: latestStore.prefs.lang,
          mode: latestStore.prefs.modelMode,
          webSearch: 'off',
          hasHubContext: true,
          privacyCurtain: false,
          accessToken: getAccessToken(),
          signal: controller.signal,
          onDelta: (acc) => {
            if (!isStale()) patchAssistantMessage(assistantId, { text: acc });
          },
        });
        if (isStale()) return;
        setStreaming(false);
        abortRef.current = null;
        if (streamed) {
          patchAssistantMessage(assistantId, {
            text: streamed.text,
            model: streamed.model ?? relay.model ?? 'relay',
            ...(streamed.followUps.length > 0 ? { followUps: streamed.followUps } : {}),
          });
          return;
        }
      }

      setStreaming(false);
      patchAssistantMessage(assistantId, {
        text: prep.offlineDossier,
        model: 'meeting-prep',
      });
    },
    [
      appendMessages,
      assistantTasks,
      boardState.tuning.privacy,
      getAccessToken,
      hubSnapshot,
      patchAssistantMessage,
      refreshRailSnapshot,
      relay.enabled,
      relay.model,
      streaming,
    ],
  );

  /** Listens until it is hung up. Resolves to the reason when it could not start. */
  const startLive = async (
    dictation: DictationKind | null,
    onFailed: (reason: string) => void,
  ): Promise<void> => {
    if (boardState.tuning.privacy) {
      onFailed('Glance does not listen while the Privacy Curtain is on.');
      return;
    }
    const attempt = Symbol('live');
    const isOver = (): boolean => liveAttemptRef.current !== attempt;
    const end = (): void => {
      if (isOver()) return;
      liveAttemptRef.current = null;
      liveRef.current = null;
      setLiveState('closed');
      setLiveMuted(false);
      setLiveLevel(0);
    };
    wearableStopRef.current?.();
    liveAttemptRef.current = attempt;
    stopGlanceSpeech();
    setSpeech(null);
    setView('chat');
    setDictating(dictation);
    setDictated([]);
    setLiveTurns([]);
    setLiveUserCaption('');
    setLiveModelCaption('');
    setLiveState('connecting');
    let ready = false;
    try {
      const status = relay.checked ? relay : await probeGlanceRelay();
      if (isOver()) return;
      setRelay(status);
      if (!status.liveVoice) throw new Error('Glance Live is not available right now.');
      if (dictation !== null && !getAccessToken() && !status.localSetupAllowed) {
        throw new Error('Sign in to dictate to Glance.');
      }
      const voiceMod = await import('./glanceVoice');
      const latestStore = storeRef.current;
      const describeBoard = async (): Promise<string> =>
        buildGlanceContextPacket({
          localeName: boardState.locale.name,
          weatherSummary,
          scenarios: scenarioState.active,
          focusedWatchName: focusedEntry?.watch.name ?? null,
          watches: watchSummaries,
          tasks: await assistantTasks(),
          waitingOn: latestStore.waitingOn,
          timers: latestStore.timers,
          facts: latestStore.facts,
          hubSignals,
          hubSnapshot,
          hubSurface: hubSurfaceRef.current,
          privacyCurtain: false,
          maxBytes: MAX_LIVE_CONTEXT_BYTES,
        }).context;
      // Dictation needs nothing of the board, so nothing of it is sent.
      const context =
        dictation === null
          ? await describeBoard()
          : dictationContext(
              dictation,
              Boolean(hubSurfaceRef.current.activeNotebookPage),
              new Date(),
            );
      const dictationPort =
        dictation === null
          ? null
          : (await import('./glanceDictationSave')).createDictationPort(
              tasksStoreFor(taskScope),
              taskActions,
            );
      if (isOver()) return;
      const handle = await voiceMod.startGeminiLiveSession({
        voice: latestStore.prefs.ttsVoice,
        persona: latestStore.prefs.persona,
        volume: latestStore.prefs.volume,
        context,
        ...(dictation === null ? {} : { tools: DICTATION_TOOLS }),
        privacyCurtain: boardState.tuning.privacy,
        accessToken: getAccessToken(),
        onState: (state) => {
          if (isOver()) return;
          if (state === 'listening') ready = true;
          if (state !== 'closed') setLiveState(state);
        },
        onLevel: setLiveLevel,
        onUserTranscript: setLiveUserCaption,
        onModelTranscript: setLiveModelCaption,
        onTurnComplete: (turn) => {
          if (turn.userText || turn.modelText) {
            setLiveTurns((prev) => [...prev.slice(-12), turn]);
          }
          setLiveUserCaption('');
          setLiveModelCaption('');
        },
        onToolCall: (call) => {
          if (dictationPort !== null && isDictationTool(call)) {
            return runDictationTool(call, dictationPort, (saved) => {
              setDictated((prev) => [saved, ...prev].slice(0, 5));
              if (saved.kind === 'Task') scheduleCloudPush();
            });
          }
          const args = call.args ?? {};
          const actionType = typeof args['type'] === 'string' ? args['type'].trim() : '';
          const target = typeof args['target'] === 'string' ? args['target'].trim() : undefined;
          const allowedLive = new Set([
            'switch_scenario',
            'set_preset',
            'set_appearance',
            'set_timer',
            'cancel_timer',
            'set_volume',
          ]);
          if (call.name !== 'control_dayflow' || !allowedLive.has(actionType)) {
            return {
              status: 'disallowed_in_voice',
              message: 'This action requires text confirmation in chat.',
            };
          }
          commit(
            (prev) => {
              const exec = applyModelActions(
                prev,
                [{ type: actionType, ...(target ? { target } : {}) }],
                actionHandlers,
              );
              return exec.nextStore;
            },
            { assistant: true },
          );
          return { ok: true, executed: actionType };
        },
        onError: (msg) => {
          if (isOver()) return;
          if (ready) showToast(msg);
          else {
            end();
            onFailed(msg);
          }
        },
        onClose: end,
      });
      // Closed while the microphone was being asked for: nobody is waiting for it any more.
      if (isOver()) handle.stop();
      else liveRef.current = handle;
    } catch (err) {
      if (isOver()) return;
      end();
      onFailed(err instanceof Error ? err.message : 'Glance Live could not start.');
    }
  };

  const hangUp = (): void => {
    liveAttemptRef.current = null;
    liveRef.current?.stop();
    liveRef.current = null;
    setLiveState('closed');
    setLiveMuted(false);
    setLiveLevel(0);
  };
  const toggleLive = (): void => {
    if (liveAttemptRef.current !== null) hangUp();
    else void startLive(null, showToast);
  };
  const dictate = (kind: DictationKind): void => {
    if (liveAttemptRef.current !== null) hangUp();
    void startLive(kind, (reason) => {
      const typed = kind === 'task' ? 'Type the task here instead.' : 'Start a new page instead.';
      showToast(`${reason} ${typed}`, {
        action: {
          label: 'Open Glance',
          onClick: () => dispatch('glance:toggle', { source: 'glance' }),
        },
      });
      onClose();
      focusTypedEntry(kind);
    });
  };
  // One stable pair for the callbacks below, which would otherwise change with every render.
  const liveActionsRef = useRef({ toggleLive, dictate });
  liveActionsRef.current = { toggleLive, dictate };
  const toggleLiveVoice = useCallback((): void => liveActionsRef.current.toggleLive(), []);

  const sendPrompt = useCallback(
    async (rawText: string, fromVoice = false): Promise<void> => {
      const trimmed = rawText.trim();
      const pendingAtt = boardState.tuning.privacy ? [] : attachments;
      if (!trimmed && pendingAtt.length === 0) return;
      if (streaming) return;
      const text = trimmed || 'Analyze the attached file(s).';

      setInput('');
      setCmdIndex(0);
      setView('chat');
      stopGlanceSpeech();
      setSpeech(null);
      // The answer comes too long after this press to start making sound then.
      if (fromVoice || storeRef.current.prefs.autoSpeak) primeGlanceSpeech();

      // Inline one-shot modifiers: /deep <q> and /search <q>
      let reqMode = storeRef.current.prefs.modelMode;
      let reqSearch = storeRef.current.prefs.webSearch;
      let cleanText = text;
      if (/^\/deep\s+/i.test(cleanText)) {
        reqMode = 'deep';
        cleanText = cleanText.replace(/^\/deep\s+/i, '').trim();
      } else if (/^\/search\s+/i.test(cleanText)) {
        reqSearch = 'on';
        cleanText = cleanText.replace(/^\/search\s+/i, '').trim();
      }

      if (cleanText.toLowerCase() === '/new') {
        const fresh = createGlanceThread('New chat', []);
        commit((prev) => ({
          ...prev,
          activeThreadId: fresh.id,
          threads: [fresh, ...prev.threads].slice(0, 24),
        }));
        showToast('Started a new Glance thread');
        return;
      }

      if (cleanText.toLowerCase() === '/export') {
        if (activeThread) {
          downloadThreadMarkdown(activeThread);
          showToast('Downloaded thread Markdown');
        }
        return;
      }

      // Opens the chats on this device. Nothing is stored in the thread or sent to a provider.
      const chats = hasMark() ? matchOpenMessages(cleanText) : null;
      if (chats !== null) {
        openRequest.set(chats);
        return;
      }

      const dictation = dictationCommand(cleanText);
      if (dictation !== null) {
        liveActionsRef.current.dictate(dictation);
        return;
      }

      if (cleanText.toLowerCase() === '/live') {
        toggleLiveVoice();
        return;
      }

      const myGen = ++generationRef.current;
      const myAccount = accountKeyRef.current;
      const isStale = (): boolean =>
        generationRef.current !== myGen || accountKeyRef.current !== myAccount;

      if (pendingAtt.length > 0) setAttachments([]);
      commit((prev) => ({
        ...prev,
        patterns: recordChatInteraction(prev.patterns, prev.prefs.tracking),
      }));

      const userMsg: GlanceMessage = {
        id: makeGlanceId('u'),
        role: 'user',
        text,
        ...(pendingAtt.length > 0
          ? { attachments: pendingAtt.map((a) => ({ name: a.name, mimeType: a.mimeType })) }
          : {}),
        timestamp: Date.now(),
      };

      // Live Markets command
      const isMarketsQuery =
        cleanText.toLowerCase() === '/markets' ||
        (!relay.enabled && /\b(market|markets|crypto|bitcoin|btc|eth|s&p)\b/i.test(cleanText));
      if (isMarketsQuery) {
        if (boardState.tuning.privacy) {
          appendMessages(
            [
              userMsg,
              {
                id: makeGlanceId('a'),
                role: 'assistant',
                text: 'Market values are masked while **Privacy Curtain** (`P`) is active.',
                timestamp: Date.now(),
                model: 'market-live',
              },
            ],
            text,
          );
          return;
        }
        const assistantId = makeGlanceId('a');
        appendMessages(
          [userMsg, { id: assistantId, role: 'assistant', text: '', timestamp: Date.now() }],
          text,
        );
        setStreaming(true);
        const snap = await fetchLiveMarketSnapshot(true);
        if (isStale()) return;
        setStreaming(false);
        const lines: string[] = ['### Live Markets'];
        for (const q of snap.quotes) {
          lines.push(
            `- **${q.asset} / USD:** \`${formatSpotPrice(q.price)}\` (${formatSpotDelta(q.changePct)})`,
          );
        }
        const us2y = snap.series.find((s) => s.ticker === 'US 2Y');
        if (us2y) {
          lines.push(
            `- **${us2y.ticker} (${us2y.source}):** \`${us2y.value}\` (${us2y.change24h})`,
          );
        }
        const reply =
          lines.length > 1
            ? lines.join('\n')
            : 'Live market feeds are temporarily unavailable. Try again shortly.';
        patchAssistantMessage(assistantId, { text: reply, model: 'market-live' });
        if ((fromVoice || storeRef.current.prefs.autoSpeak) && !boardState.tuning.privacy) {
          speakReply(reply, fromVoice, fromVoice);
        }
        return;
      }

      // Live Hub slash commands (/inbox, /next, /due, /prs)
      const hubCmd = matchHubSlashCommand(cleanText);
      if (hubCmd) {
        const assistantId = makeGlanceId('a');
        appendMessages(
          [userMsg, { id: assistantId, role: 'assistant', text: '', timestamp: Date.now() }],
          text,
        );
        setStreaming(true);
        const reply = await runGlanceHubCommand(hubCmd, {
          accessToken: getAccessToken(),
          masked: boardState.tuning.privacy,
        });
        if (isStale()) return;
        setStreaming(false);
        patchAssistantMessage(assistantId, { text: reply, model: 'hub-live' });
        if ((fromVoice || storeRef.current.prefs.autoSpeak) && !boardState.tuning.privacy) {
          speakReply(reply, fromVoice, fromVoice);
        }
        return;
      }

      // Meeting Prep command (/prep [query])
      const isPrepCommand =
        cleanText.toLowerCase() === '/prep' || cleanText.toLowerCase().startsWith('/prep ');
      if (isPrepCommand) {
        if (boardState.tuning.privacy) {
          appendMessages(
            [
              userMsg,
              {
                id: makeGlanceId('a'),
                role: 'assistant',
                text: 'Meeting Prep is disabled while **Privacy Curtain** (`P`) is active.',
                timestamp: Date.now(),
                model: 'meeting-prep',
              },
            ],
            text,
          );
          return;
        }
        const snap = hubSnapshot ?? (await refreshRailSnapshot(false));
        if (isStale()) return;
        const query = cleanText.slice(5).trim().toLowerCase();
        const events = snap?.events ?? [];
        const picked = query
          ? events.find((e) => e.title.toLowerCase().includes(query))
          : (findUpNextEvent(events) ?? events[0]);
        if (!picked) {
          appendMessages(
            [
              userMsg,
              {
                id: makeGlanceId('a'),
                role: 'assistant',
                text: query
                  ? `No upcoming calendar event matched **"${cleanText.slice(5).trim()}"**.`
                  : 'No upcoming meetings found across connected calendars. Connect Google/Outlook/ICS in **Hub** or **Memory** to run `/prep`.',
                timestamp: Date.now(),
                model: 'meeting-prep',
              },
            ],
            text,
          );
          return;
        }
        await handlePrepMeeting(picked);
        return;
      }

      const isBriefCommand =
        cleanText.toLowerCase() === '/brief' || cleanText.toLowerCase() === 'brief me';

      // Fast local slash/direct actions when Relay is offline OR for explicit slash commands
      const runLocalFallback = (
        targetText: string,
        ownTasks: readonly GlanceTask[],
        snap: GlanceHubSnapshot | null,
        assistantMsgId?: string,
      ): void => {
        const res = runGlanceLocalBrain(targetText, {
          store: storeRef.current,
          tasks: ownTasks,
          ownerName: account.displayName || account.email || '',
          localeName: boardState.locale.name,
          weather,
          entries: scopedEntries,
          focusedEntry,
          satellites: [...satellites, ...DEFAULT_SATELLITES],
          anomalies,
          hubSnapshot: snap,
          hubSurface: hubSurfaceRef.current,
          privacyCurtain: boardState.tuning.privacy,
          relayEnabled: relay.enabled,
          liveVoiceReady: relay.liveVoice,
          googleConnected: google.connected,
        });

        if (res.specialCommand === 'new_thread') {
          const fresh = createGlanceThread('New chat', []);
          commit((prev) => ({
            ...prev,
            activeThreadId: fresh.id,
            threads: [fresh, ...prev.threads].slice(0, 24),
          }));
          return;
        }
        if (res.specialCommand === 'export_thread' && activeThread) {
          downloadThreadMarkdown(activeThread);
        }
        if (res.specialCommand === 'start_live') {
          toggleLiveVoice();
        }

        let undoEntries: GlanceMessage['undoEntries'];
        let actionPills: GlanceMessage['actionPills'];
        if (res.actions.length > 0 || res.createdRoutine || res.specialCommand === 'brief') {
          commit(
            (prev) => {
              let working = prev;
              if (res.createdRoutine) {
                working = {
                  ...working,
                  routines: [res.createdRoutine, ...working.routines].slice(0, 20),
                };
              }
              if (res.specialCommand === 'brief') {
                working = {
                  ...working,
                  patterns: { ...working.patterns, lastBriefDay: todayDateKey() },
                };
              }
              if (res.actions.length > 0) {
                const exec = applyDirectUserActions(working, res.actions, actionHandlers);
                undoEntries = exec.undoEntries.length > 0 ? exec.undoEntries : undefined;
                actionPills = exec.actionPills.length > 0 ? exec.actionPills : undefined;
                return exec.nextStore;
              }
              return working;
            },
            { sync: res.actions.some((a) => a.type === 'save_fact' || a.type === 'add_note') },
          );
          if (res.actions.length > 0 || res.createdRoutine) flashGlanceMood('happy', 1100);
        }

        if (res.switchView) {
          setView(res.switchView.view);
          if (res.switchView.toolsTab) setToolsSubTab(res.switchView.toolsTab);
        }

        const replyText =
          res.specialCommand === 'brief' && snap
            ? buildOfflineChiefOfStaffBrief({
                localeName: boardState.locale.name,
                weatherSummary,
                watches: watchSummaries,
                tasks: ownTasks,
                waitingOn: storeRef.current.waitingOn,
                hubSnapshot: snap,
                privacyCurtain: boardState.tuning.privacy,
              })
            : res.specialCommand === 'brief'
              ? composeLocalBriefing({
                  store: storeRef.current,
                  tasks: ownTasks,
                  ownerName: account.displayName || account.email || '',
                  localeName: boardState.locale.name,
                  weather,
                  entries: scopedEntries,
                  focusedEntry,
                  satellites: [...satellites, ...DEFAULT_SATELLITES],
                  anomalies,
                  hubSnapshot: snap,
                  privacyCurtain: boardState.tuning.privacy,
                  relayEnabled: relay.enabled,
                  liveVoiceReady: relay.liveVoice,
                  googleConnected: google.connected,
                })
              : res.reply;

        const patch: Partial<GlanceMessage> = {
          text: replyText,
          model: 'local-engine',
          ...(res.drafts && res.drafts.length > 0 ? { drafts: res.drafts } : {}),
          ...(res.appChoice ? { appChoice: res.appChoice } : {}),
          ...(actionPills ? { actionPills } : {}),
          ...(undoEntries ? { undoEntries } : {}),
        };

        if (assistantMsgId) {
          patchAssistantMessage(assistantMsgId, patch);
        } else {
          appendMessages(
            [
              userMsg,
              {
                id: makeGlanceId('a'),
                role: 'assistant',
                text: replyText,
                timestamp: Date.now(),
                ...patch,
              },
            ],
            text,
          );
        }

        if (
          res.spoken !== '' &&
          (fromVoice || storeRef.current.prefs.autoSpeak) &&
          !boardState.tuning.privacy
        ) {
          speakReply(res.spoken || replyText, fromVoice, fromVoice);
        }
      };

      // Conversational answer to a pending Desktop-vs-Web App Choice card ("desktop" / "web")
      const prevMsgs = activeThread?.messages ?? [];
      const lastAssistant = [...prevMsgs].reverse().find((m) => m.role === 'assistant');
      if (lastAssistant?.appChoice && !lastAssistant.appChoice.chosen) {
        const lowerAns = cleanText.toLowerCase();
        const pickedMode: GlanceAppLaunchMode | null =
          /^(?:on\s+)?(?:desktop|desktop app|native|local|locally)\b/.test(lowerAns)
            ? 'desktop'
            : /^(?:on\s+)?(?:the\s+)?(?:web|browser|online|web app)\b/.test(lowerAns)
              ? 'web'
              : null;
        if (pickedMode) {
          const choice = lastAssistant.appChoice;
          const app = getGlanceAppById(choice.appId);
          if (app) {
            launchGlanceApp(app, pickedMode);
            commit(
              (prev) => ({
                ...prev,
                prefs: {
                  ...prev.prefs,
                  appLaunchPrefs: {
                    ...prev.prefs.appLaunchPrefs,
                    [app.id]: pickedMode,
                  },
                },
                threads: prev.threads.map((th) =>
                  th.id !== prev.activeThreadId
                    ? th
                    : {
                        ...th,
                        messages: th.messages.map((m) =>
                          m.id === lastAssistant.id && m.appChoice
                            ? { ...m, appChoice: { ...m.appChoice, chosen: pickedMode } }
                            : m,
                        ),
                      },
                ),
              }),
              { sync: true },
            );
            flashGlanceMood('happy', 1100);
            const pills: {
              label: string;
              href?: string;
              appId?: string;
              appMode?: GlanceAppLaunchMode;
            }[] = [];
            if (app.desktopUri) {
              pills.push({ label: `${app.name} (Desktop)`, appId: app.id, appMode: 'desktop' });
            }
            if (app.webUrl) {
              pills.push({ label: `${app.name} (Web)`, href: app.webUrl });
            }
            const reply = `Launching **${app.name}** on **${pickedMode === 'desktop' ? 'Desktop' : 'Web'}** — saved as your default preference.`;
            appendMessages(
              [
                userMsg,
                {
                  id: makeGlanceId('a'),
                  role: 'assistant',
                  text: reply,
                  model: 'local-engine',
                  actionPills: pills,
                  timestamp: Date.now(),
                },
              ],
              text,
            );
            if ((fromVoice || storeRef.current.prefs.autoSpeak) && !boardState.tuning.privacy) {
              speakReply(`Opening ${app.name} on ${pickedMode}.`, fromVoice, fromVoice);
            }
            return;
          }
        }
      }

      // Direct natural-language app & volume commands run immediately locally even when Gemini is active
      const directAppCmd =
        /^(?:(?:hey\s+glance[\s,-]*)?(?:open|launch|start)\s+(?:app\s+)?(.+)|(?:always\s+open|prefer|use)\s+.+\s+(?:on|in|for|as)\s+(?:desktop|web|browser|online|native|local)\b.*)$/i.exec(
          cleanText,
        );
      const isDirectKnownApp = Boolean(
        directAppCmd && (directAppCmd[1] ? matchGlanceApp(directAppCmd[1]) !== null : true),
      );
      const isDirectVolumeCmd =
        /^(?:hey\s+glance[\s,-]*)?(?:(?:set\s+)?(?:glance\s+)?volume(?:\s+to)?\s+\d{1,3}\s*%?|volume\s+(?:max|full|half|low|mute|off)|(?:turn\s+(?:the\s+|your\s+)?)?(?:volume\s+(?:up|down)|louder|softer|quieter|(?:increase|decrease|raise|lower)\s+volume))\b/i.test(
          cleanText,
        );
      const isDirectHubCmd =
        hubSurfaceRef.current.active &&
        (/^(?:open|go to|switch to|show)\s+(?:hub\s+)?(?:command|mail|calendar|tasks|notebook|workspace)(?:\s+(?:tab|studio|screen))?$/i.test(
          cleanText,
        ) ||
          /^(?:where am i|what am i looking at|what'?s on my screen|current screen|hub context)\b/i.test(
            cleanText,
          ) ||
          /^(?:take notes?(?:\s+on\s+this)?|create (?:a )?note (?:for|from) this|notes? on this|(?:create|add|make)\s+(?:a\s+)?task\s+(?:from|for)\s+(?:this|this email|this meeting|this event))\b/i.test(
            cleanText,
          ));

      // Explicit non-brief slash commands (except /deep and /search) run instantly locally
      const isInstantSlash =
        cleanText.startsWith('/') && !isBriefCommand && !/^\/(deep|search)\b/i.test(text);
      if (
        isInstantSlash ||
        isDirectKnownApp ||
        isDirectVolumeCmd ||
        isDirectHubCmd ||
        (!relay.enabled && !isBriefCommand)
      ) {
        const ownTasks = tasksRef.current.view;
        runLocalFallback(cleanText, ownTasks, hubSnapshot);
        return;
      }

      const assistantId = makeGlanceId('a');
      appendMessages(
        [userMsg, { id: assistantId, role: 'assistant', text: '', timestamp: Date.now() }],
        text,
      );

      const shouldHydrate =
        !boardState.tuning.privacy && (isBriefCommand || promptNeedsHubContext(cleanText));
      setStreaming(true);
      const hydratedSnapshot = shouldHydrate
        ? await hydrateHubSnapshot({
            accountKey: myAccount,
            accessToken: getAccessToken(),
            forceRefresh: isBriefCommand,
          })
        : null;
      if (isStale()) return;
      if (hydratedSnapshot) setHubSnapshot(hydratedSnapshot);

      const latestStore = storeRef.current;
      const ownTasks = await assistantTasks();
      if (isStale()) return;

      const packet = buildGlanceContextPacket({
        localeName: boardState.locale.name,
        weatherSummary,
        scenarios: scenarioState.active,
        focusedWatchName: focusedEntry?.watch.name ?? null,
        watches: watchSummaries,
        tasks: ownTasks,
        waitingOn: latestStore.waitingOn,
        timers: latestStore.timers,
        facts: latestStore.facts,
        hubSignals,
        hubSnapshot: hydratedSnapshot,
        hubSurface: hubSurfaceRef.current,
        privacyCurtain: boardState.tuning.privacy,
      });

      if (relay.enabled) {
        const controller = new AbortController();
        abortRef.current = controller;
        const promptForModel = isBriefCommand
          ? 'Give me a concise executive Chief-of-Staff briefing for today based on my current context. Highlight urgent meetings, conflicts, unavailable sources, high-priority/overdue tasks, Waiting-On items, weather, and top watches.'
          : cleanText;

        const streamed = await streamGlanceChat({
          message: promptForModel,
          history: activeThread?.messages ?? [],
          context: packet.context,
          persona: latestStore.prefs.persona,
          lang: latestStore.prefs.lang,
          mode: reqMode,
          webSearch: reqSearch,
          hasHubContext: packet.hasHubContext,
          privacyCurtain: boardState.tuning.privacy,
          ...(pendingAtt.length > 0 ? { attachments: pendingAtt } : {}),
          accessToken: getAccessToken(),
          signal: controller.signal,
          onDelta: (acc) => {
            if (!isStale()) {
              patchAssistantMessage(assistantId, { text: acc });
            }
          },
        });
        if (isStale()) return;
        setStreaming(false);
        abortRef.current = null;

        if (streamed) {
          let proposals = [] as ReturnType<typeof applyModelActions>['proposals'];
          let undoEntries = [] as ReturnType<typeof applyModelActions>['undoEntries'];
          let actionPills = [] as ReturnType<typeof applyModelActions>['actionPills'];
          if (streamed.completed && (streamed.actions.length > 0 || isBriefCommand)) {
            commit(
              (prev) => {
                const base = isBriefCommand
                  ? { ...prev, patterns: { ...prev.patterns, lastBriefDay: todayDateKey() } }
                  : prev;
                if (streamed.actions.length === 0) return base;
                const exec = applyModelActions(base, streamed.actions, actionHandlers);
                proposals = exec.proposals;
                undoEntries = exec.undoEntries;
                actionPills = exec.actionPills;
                return exec.nextStore;
              },
              { assistant: true },
            );
            if (streamed.actions.length > 0) flashGlanceMood('happy', 1100);
          }

          patchAssistantMessage(assistantId, {
            text: streamed.completed
              ? streamed.text
              : `${streamed.text}\n\n_(Stream interrupted before completion — no actions were executed.)_`,
            model: streamed.model ?? relay.model ?? 'relay',
            ...(streamed.citations.length > 0 ? { citations: streamed.citations } : {}),
            ...(streamed.searchQueries.length > 0 ? { searchQueries: streamed.searchQueries } : {}),
            ...(streamed.drafts.length > 0 ? { drafts: streamed.drafts } : {}),
            ...(actionPills.length > 0 ? { actionPills } : {}),
            ...(proposals.length > 0 ? { proposals } : {}),
            ...(streamed.externalProposals.length > 0
              ? { externalProposals: streamed.externalProposals }
              : {}),
            ...(undoEntries.length > 0 ? { undoEntries } : {}),
            ...(streamed.followUps.length > 0 ? { followUps: streamed.followUps } : {}),
            ...(streamed.grounded ? { grounded: true } : {}),
            ...(packet.sourceBadges.length > 0 ? { sources: packet.sourceBadges } : {}),
          });

          if ((fromVoice || latestStore.prefs.autoSpeak) && !boardState.tuning.privacy) {
            speakReply(streamed.spoken ?? streamed.text, fromVoice, fromVoice);
          }
          return;
        }
      }

      setStreaming(false);
      runLocalFallback(cleanText, ownTasks, hydratedSnapshot, assistantId);
    },
    [
      account.displayName,
      account.email,
      actionHandlers,
      activeThread,
      anomalies,
      appendMessages,
      assistantTasks,
      attachments,
      boardState.locale.name,
      boardState.tuning.privacy,
      commit,
      focusedEntry,
      getAccessToken,
      google.connected,
      handlePrepMeeting,
      hubSignals,
      hubSnapshot,
      patchAssistantMessage,
      refreshRailSnapshot,
      relay.enabled,
      relay.liveVoice,
      relay.model,
      satellites,
      scenarioState.active,
      scopedEntries,
      speakReply,
      streaming,
      toggleLiveVoice,
      watchSummaries,
      weather,
      weatherSummary,
    ],
  );

  // Voice dictation with live interim banner + Gemini Audio STT fallback
  const toggleVoiceInput = useCallback(async (): Promise<void> => {
    if (boardState.tuning.privacy) {
      showToast('Voice input is disabled while Privacy Curtain is active');
      return;
    }
    if (listening) {
      if (dictationRef.current) {
        const handle = dictationRef.current;
        dictationRef.current = null;
        setListening(false);
        setInterimText('Transcribing audio…');
        const mine = micRef.current;
        const text = await handle.stopAndTranscribe();
        if (micRef.current !== mine) return;
        setInterimText('');
        if (text) {
          setInput(text);
          void sendPrompt(text, true);
        }
        return;
      }
      recRef.current?.stop();
      setListening(false);
      setInterimText('');
      return;
    }

    wearableStopRef.current?.();
    setView((prev) => (prev === 'wearable' ? 'chat' : prev));
    stopGlanceSpeech();
    setSpeech(null);

    const Ctor = getSpeechRecognitionCtor();
    const preferGemini =
      (storeRef.current.prefs.sttMode === 'gemini' && relay.stt) ||
      (storeRef.current.prefs.sttMode === 'auto' && !Ctor && relay.stt);

    if (preferGemini) {
      const mine = micRef.current;
      try {
        const voiceMod = await import('./glanceVoice');
        const handle = await voiceMod.startGeminiDictation({
          accessToken: getAccessToken(),
          lang: effectiveLang(),
        });
        if (micRef.current !== mine) {
          handle.cancel();
          return;
        }
        dictationRef.current = handle;
        setListening(true);
        setInterimText('Listening via Gemini Audio STT — click mic or release Alt+G to send');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not access microphone.');
      }
      return;
    }

    if (!Ctor) {
      showToast('Speech recognition is unavailable in this browser');
      return;
    }
    const rec = new Ctor();
    rec.lang = effectiveLang();
    rec.continuous = false;
    rec.interimResults = true;
    let finalText = '';
    rec.onresult = (ev) => {
      let interim = '';
      for (let i = 0; i < ev.results.length; i += 1) {
        const r = ev.results[i];
        const part = r?.[0]?.transcript ?? '';
        if (r?.isFinal) finalText += part;
        else interim += part;
      }
      setInterimText((finalText + interim).trim() || 'Listening…');
    };
    rec.onerror = () => {
      setListening(false);
      setInterimText('');
    };
    rec.onend = () => {
      setListening(false);
      setInterimText('');
      recRef.current = null;
      const clean = finalText.trim();
      if (clean) {
        setInput(clean);
        void sendPrompt(clean, true);
      }
    };
    recRef.current = rec;
    setListening(true);
    setInterimText('Listening…');
    try {
      rec.start();
    } catch {
      setListening(false);
      setInterimText('');
    }
  }, [boardState.tuning.privacy, effectiveLang, getAccessToken, listening, relay.stt, sendPrompt]);

  startVoiceListeningRef.current = toggleVoiceInput;

  // Subscribe to workspace-wide Alt+G Push-to-Talk events
  useEffect(() => {
    return subscribeGlancePtt((ev) => {
      if (ev === 'start' && !listening) {
        void toggleVoiceInput();
      } else if (ev === 'stop' && listening) {
        void toggleVoiceInput();
      }
    });
  }, [listening, toggleVoiceInput]);

  // Wake word ("Hey Glance") listener when closed, idle, Privacy Curtain off, not quiet
  useEffect(() => {
    const shouldWake =
      !open &&
      store.prefs.wakeWord &&
      !privacyActive &&
      !quietNow &&
      !listening &&
      liveState === 'closed';
    if (!shouldWake) {
      wakeRecRef.current?.stop();
      wakeRecRef.current = null;
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = effectiveLang();
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      for (let i = 0; i < ev.results.length; i += 1) {
        const transcript = (ev.results[i]?.[0]?.transcript ?? '').trim();
        const wakeMatch = /\bhey\s+glance\b[\s,]*(.*)$/i.exec(transcript);
        if (wakeMatch) {
          rec.stop();
          const tail = (wakeMatch[1] ?? '').trim();
          dispatch('glance:toggle', { source: 'glance' });
          if (tail.length >= 3) {
            setTimeout(() => void sendPrompt(tail, true), 120);
          }
          break;
        }
      }
    };
    rec.onerror = () => {
      wakeRecRef.current = null;
    };
    rec.onend = () => {
      wakeRecRef.current = null;
    };
    wakeRecRef.current = rec;
    try {
      rec.start();
    } catch {
      wakeRecRef.current = null;
    }
    return () => {
      rec.stop();
      wakeRecRef.current = null;
    };
  }, [
    dispatch,
    effectiveLang,
    listening,
    liveState,
    open,
    privacyActive,
    quietNow,
    sendPrompt,
    store.prefs.wakeWord,
  ]);

  // Consume initialCommand when opened with a prompt
  useEffect(() => {
    if (open && initialCommand) {
      onConsumeInitialCommand?.();
      void sendPrompt(initialCommand);
    }
  }, [initialCommand, onConsumeInitialCommand, open, sendPrompt]);

  // Focus composer on open
  useEffect(() => {
    if (open && view === 'chat') {
      const id = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 20);
      return () => clearTimeout(id);
    }
    return undefined;
  }, [open, view]);

  // Auto-scroll messages to bottom as new turns or streamed chunks arrive
  const messageCount = activeThread?.messages.length ?? 0;
  const lastMsgLen = activeThread?.messages[messageCount - 1]?.text.length ?? 0;
  useEffect(() => {
    if (messageCount >= 0 && lastMsgLen >= 0 && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [lastMsgLen, messageCount]);

  // Click-outside to close bubble mode (never closes while expanded or editing/dispatching proposals)
  useEffect(() => {
    if (!open || isExpanded) return;
    const onPointerDown = (ev: PointerEvent): void => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      if (bubbleRef.current?.contains(target)) return;
      if (target.closest('.df-glance-trigger, .df-glance-anchor, .df-ws-toast')) return;
      handleSafeDismiss();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [handleSafeDismiss, isExpanded, open]);

  // Keyboard shortcuts: Esc closes/collapses, Shift+G toggles Orbit expansion
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        handleSafeDismiss();
        return;
      }
      const target = ev.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (!inField && ev.shiftKey && (ev.key === 'G' || ev.key === 'g')) {
        ev.preventDefault();
        toggleLayoutMode();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleSafeDismiss, open, toggleLayoutMode]);

  const addFilesAsAttachments = useCallback(
    async (files: FileList | readonly File[]): Promise<void> => {
      if (boardState.tuning.privacy) {
        showToast('Attachments are disabled while Privacy Curtain is active.');
        return;
      }
      const allowed = new Set([
        'image/png',
        'image/jpeg',
        'image/webp',
        'image/gif',
        'application/pdf',
        'text/plain',
        'text/markdown',
        'text/csv',
        'application/json',
      ]);
      const list = Array.from(files).slice(0, 4);
      const next: GlanceAttachmentInput[] = [];
      for (const file of list) {
        const mime = file.type || (file.name.endsWith('.md') ? 'text/markdown' : 'text/plain');
        if (!allowed.has(mime)) {
          showToast(`Unsupported file type: ${file.name}`);
          continue;
        }
        if (file.size > 4 * 1024 * 1024) {
          showToast(`${file.name} exceeds 4 MB limit.`);
          continue;
        }
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
          bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        }
        next.push({
          name: file.name.slice(0, 100),
          mimeType: mime,
          data: btoa(bin),
        });
      }
      if (next.length > 0) {
        setAttachments((prev) => [...prev, ...next].slice(0, 4));
      }
    },
    [boardState.tuning.privacy],
  );

  const slashMatches = useMemo(() => {
    if (!input.startsWith('/') || /\s/.test(input.slice(1))) return [];
    const q = input.toLowerCase();
    return GLANCE_SLASH_COMMANDS.filter((c) => c.cmd.toLowerCase().startsWith(q)).slice(0, 8);
  }, [input]);

  const pickSlashCommand = useCallback(
    (cmd: string): void => {
      setCmdIndex(0);
      if (cmd.endsWith(' ')) {
        setInput(cmd);
        inputRef.current?.focus();
      } else {
        setInput('');
        void sendPrompt(cmd);
      }
    },
    [sendPrompt],
  );

  const handleInputKeyDown = (ev: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (slashMatches.length === 0) return;
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      setCmdIndex((prev) => (prev + 1) % slashMatches.length);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setCmdIndex((prev) => (prev - 1 + slashMatches.length) % slashMatches.length);
    } else if (ev.key === 'Tab' || ev.key === 'Enter') {
      const picked = slashMatches[Math.min(cmdIndex, slashMatches.length - 1)];
      if (picked) {
        ev.preventDefault();
        pickSlashCommand(picked.cmd);
      }
    } else if (ev.key === 'Escape') {
      ev.stopPropagation();
      setInput('');
      setCmdIndex(0);
    }
  };

  // Header drag-to-move for bubble mode (wired natively to keep <header> semantically static)
  useEffect(() => {
    if (!open) return;
    const head = headRef.current;
    if (!head) return;
    const onDown = (ev: PointerEvent): void => {
      if (isExpandedRef.current || ev.button !== 0) return;
      if ((ev.target as HTMLElement | null)?.closest('button, a, input, select')) return;
      dragRef.current = {
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        baseX: dragOffsetRef.current.x,
        baseY: dragOffsetRef.current.y,
      };
      head.setPointerCapture(ev.pointerId);
    };
    const onMove = (ev: PointerEvent): void => {
      const d = dragRef.current;
      if (!d || ev.pointerId !== d.pointerId) return;
      const dx = d.baseX + (ev.clientX - d.startX);
      const dy = d.baseY + (ev.clientY - d.startY);
      const isCorner = presence.anchorPlacement === 'corner-bottom-right';
      setDragOffset({
        x: Math.max(-window.innerWidth + 320, Math.min(isCorner ? 16 : 80, dx)),
        y: isCorner
          ? Math.max(-window.innerHeight + 280, Math.min(80, dy))
          : Math.max(-120, Math.min(window.innerHeight - 260, dy)),
      });
    };
    const onUp = (ev: PointerEvent): void => {
      if (dragRef.current && ev.pointerId === dragRef.current.pointerId) {
        dragRef.current = null;
      }
    };
    const onDblClick = (): void => {
      if (!isExpandedRef.current) setDragOffset({ x: 0, y: 0 });
    };
    head.addEventListener('pointerdown', onDown);
    head.addEventListener('pointermove', onMove);
    head.addEventListener('pointerup', onUp);
    head.addEventListener('dblclick', onDblClick);
    return () => {
      head.removeEventListener('pointerdown', onDown);
      head.removeEventListener('pointermove', onMove);
      head.removeEventListener('pointerup', onUp);
      head.removeEventListener('dblclick', onDblClick);
    };
  }, [open, presence.anchorPlacement]);

  // Dynamic suggestion chips (context-aware across Hub screens or Orbit follow-ups)
  const suggestionChips = useMemo(() => {
    const msgs = activeThread?.messages ?? [];
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const fu = msgs[i]?.followUps;
      if (fu && fu.length > 0) return fu.slice(0, 5);
    }
    if (hubSurface.active && !privacyActive) {
      if (hubSurface.screen === 'mail') {
        return hubSurface.selectedEmail
          ? [
              'Summarize this email',
              'Draft a reply',
              'Create task from this email',
              'Take notes on this',
            ]
          : ['/inbox', 'Add a task', 'Write a note', 'Brief me'];
      }
      if (hubSurface.screen === 'calendar') {
        return hubSurface.selectedEvent
          ? ['Prep for this meeting', 'Take notes on this', 'Create task from this event', '/next']
          : ['/next', 'Brief me', 'Add a task', 'Write a note'];
      }
      if (hubSurface.screen === 'tasks') {
        return ['Add a task', 'My tasks', 'Prioritize my day', 'Write a note'];
      }
      if (hubSurface.screen === 'notebook') {
        return hubSurface.activeNotebookPage
          ? ['Write a note', 'Add a task', 'My tasks', 'Brief me']
          : ['/notebook Meeting Notes | Key points', 'Add a task', 'Brief me'];
      }
      return ['Brief me', 'Add a task', 'Write a note', 'My agenda'];
    }
    const base = ['Brief me', 'My tasks', 'My agenda', 'Summarize story'];
    if (patternSummary.suggestedScenario && !privacyActive) {
      const lbl =
        patternSummary.suggestedScenario[0]!.toUpperCase() +
        patternSummary.suggestedScenario.slice(1);
      base.splice(2, 0, `Switch to ${lbl}`);
    } else if (recommendedSite && !privacyActive) {
      base.push(`Pin ${recommendedSite.site.name}`);
    } else {
      base.push('/prep');
    }
    return base.slice(0, 5);
  }, [
    activeThread?.messages,
    hubSurface.active,
    hubSurface.activeNotebookPage,
    hubSurface.screen,
    hubSurface.selectedEmail,
    hubSurface.selectedEvent,
    patternSummary.suggestedScenario,
    privacyActive,
    recommendedSite,
  ]);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    return [...store.threads]
      .filter((t) => {
        if (!q) return true;
        return (
          t.title.toLowerCase().includes(q) ||
          t.messages.some((m) => m.text.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }, [store.threads, threadSearch]);

  if (!open) return null;

  const handleSubmit = (ev: FormEvent): void => {
    ev.preventDefault();
    void sendPrompt(input, false);
  };

  const openTaskCount = tasks.filter((t) => !t.done).length;
  const openWaitCount = store.waitingOn.filter((w) => w.status === 'open').length;
  const isCornerAnchor =
    presence.anchorEl !== null && presence.anchorPlacement === 'corner-bottom-right';
  const isOrbitAnchor =
    presence.anchorEl !== null && presence.anchorPlacement === 'orbit-top-right';
  const isAnchored = isOrbitAnchor || isCornerAnchor;
  const showRail = isExpanded && isAnchored && store.prefs.showContextRail;
  const geminiDisabledTip = 'Connect Gemini in Memory & Settings or Admin → Integrations to enable';

  const statusLine = privacyActive
    ? 'Privacy Curtain active · Hub withheld'
    : liveState !== 'closed'
      ? `Gemini Live · ${liveState}`
      : listening
        ? 'Listening…'
        : streaming
          ? 'Thinking…'
          : speaking
            ? 'Speaking…'
            : hubSurface.active
              ? `${hubSurface.screenLabel}${relay.enabled ? ' · AI ready' : ' · Local'}`
              : relay.enabled
                ? `${relay.provider}${relay.model ? ` · ${store.prefs.modelMode === 'deep' && relay.proModel ? relay.proModel : relay.model}` : ''}`
                : store.prefs.wakeWord
                  ? 'Listening for "Hey Glance"'
                  : 'Online · Local assistant';

  const greetingText = (() => {
    const who = firstName(account.displayName || account.email || '');
    if (hubSurface.active && !privacyActive) {
      const contextHint = hubSurface.selectedEmail
        ? ` I see you're reading **"${hubSurface.selectedEmail.subject}"**.`
        : hubSurface.selectedEvent
          ? ` I see **"${hubSurface.selectedEvent.title}"** selected on your calendar.`
          : hubSurface.activeNotebookPage
            ? ` I see your Notebook page **"${hubSurface.activeNotebookPage.title}"** is open.`
            : '';
      return `${greetingWord()}${who ? `, ${who}` : ''}. I'm **Glance** in **${hubSurface.screenLabel}**.${contextHint} Ask me to write tasks, create Notebook pages, summarize, or help in your workspace.`;
    }
    return `${greetingWord()}${who ? `, ${who}` : ''}. I'm **Glance** — your personal assistant for briefings, tasks, agenda, memory, research, and DayFlow control. Ask naturally or type \`/\` for commands${relay.liveVoice ? ' (or tap **Live** to talk)' : ''}.`;
  })();

  const bubbleClasses = [
    'df-glance-bubble',
    isOrbitAnchor && isExpanded ? 'df-glance-bubble--expanded' : '',
    isCornerAnchor ? 'df-glance-bubble--corner' : '',
    isCornerAnchor && isExpanded ? 'df-glance-bubble--corner-expanded' : '',
    !isAnchored ? 'df-glance-bubble--floating' : '',
    store.prefs.largeText ? 'df-glance-bubble--large' : '',
    dragOver ? 'is-dragover' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const panel = (
    <section
      ref={bubbleRef}
      className={bubbleClasses}
      role="dialog"
      aria-modal="false"
      aria-label="Glance personal assistant"
      data-motion={motion}
      style={
        !isExpanded
          ? ({
              '--glance-dx': `${dragOffset.x}px`,
              '--glance-dy': `${dragOffset.y}px`,
            } as React.CSSProperties)
          : undefined
      }
      onDragOver={(ev) => {
        if (!privacyActive) {
          ev.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(ev) => {
        ev.preventDefault();
        setDragOver(false);
        if (ev.dataTransfer.files?.length) {
          void addFilesAsAttachments(ev.dataTransfer.files);
        }
      }}
    >
      <header
        ref={headRef}
        className="df-glance-head"
        title={isExpanded ? undefined : 'Drag to move · Double-click to reset'}
      >
        <div className="df-glance-id">
          <img src="/alpha/media/glance-avatar-128.webp" alt="" width={30} height={30} />
          <div className="df-glance-titles">
            <h2>Glance</h2>
            <small>{statusLine}</small>
          </div>
        </div>
        <div className="df-glance-head-actions">
          <div className="df-glance-vol-wrap">
            <button
              type="button"
              className="df-ws-icon-btn"
              aria-pressed={store.prefs.autoSpeak && store.prefs.volume > 0}
              aria-label={
                store.prefs.autoSpeak && store.prefs.volume > 0
                  ? 'Mute voice replies'
                  : 'Enable voice replies'
              }
              title={
                store.prefs.autoSpeak && store.prefs.volume > 0
                  ? `Mute voice replies (Volume ${Math.round(store.prefs.volume * 100)}%)`
                  : 'Enable voice replies'
              }
              onClick={() => {
                const currentlyAudible = store.prefs.autoSpeak && store.prefs.volume > 0;
                const next = !currentlyAudible;
                const restoredVol = next && store.prefs.volume <= 0 ? 0.8 : store.prefs.volume;
                if (!next) {
                  stopGlanceSpeech();
                  setSpeech(null);
                } else {
                  setActiveGlanceVolume(restoredVol);
                  liveRef.current?.setVolume(restoredVol);
                }
                commit(
                  (prev) => ({
                    ...prev,
                    prefs: { ...prev.prefs, autoSpeak: next, volume: restoredVol },
                  }),
                  { sync: true },
                );
              }}
            >
              <Icon
                name={store.prefs.autoSpeak && store.prefs.volume > 0 ? 'volume-2' : 'volume-x'}
                size={15}
              />
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              className="df-glance-vol-slider df-glance-vol-slider--compact"
              aria-label="Glance voice volume"
              title={`Glance volume: ${Math.round(store.prefs.volume * 100)}%`}
              value={store.prefs.autoSpeak ? Math.round(store.prefs.volume * 100) : 0}
              onChange={(e) => handleVolumeChange(Number(e.target.value) / 100)}
            />
          </div>
          {isAnchored && isExpanded ? (
            <button
              type="button"
              className="df-glance-chip"
              aria-pressed={store.prefs.showContextRail}
              title="Toggle Live Context rail"
              onClick={() =>
                commit((prev) => ({
                  ...prev,
                  prefs: { ...prev.prefs, showContextRail: !prev.prefs.showContextRail },
                }))
              }
            >
              Context
            </button>
          ) : null}
          {isAnchored ? (
            <button
              type="button"
              className="df-ws-icon-btn"
              aria-pressed={isExpanded}
              aria-label={
                isExpanded
                  ? 'Collapse to compact chat bubble'
                  : isCornerAnchor
                    ? 'Expand workspace assistant'
                    : 'Expand to Orbit panel'
              }
              title={
                isExpanded
                  ? 'Collapse to chat bubble (Shift+G)'
                  : isCornerAnchor
                    ? 'Expand workspace assistant (Shift+G)'
                    : 'Expand to center Orbit panel (Shift+G)'
              }
              onClick={toggleLayoutMode}
            >
              <Icon name={isExpanded ? 'minimize-2' : 'maximize-2'} size={15} />
            </button>
          ) : null}
          <button
            type="button"
            className="df-ws-icon-btn"
            aria-label="Close Glance"
            title="Close Glance (Esc)"
            onClick={handleSafeDismiss}
          >
            <Icon name="x" size={16} />
          </button>
        </div>
      </header>

      <fieldset className="df-glance-tabs" aria-label="Glance sections">
        {(['chat', 'tools', 'memory', 'threads', 'wearable'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            className="df-glance-tab"
            aria-pressed={view === tab}
            onClick={() => setView(tab)}
          >
            {tab === 'chat'
              ? 'Chat'
              : tab === 'tools'
                ? `Tools (${openTaskCount + openWaitCount})`
                : tab === 'memory'
                  ? 'Memory'
                  : tab === 'wearable'
                    ? 'Voice & glasses'
                    : `Threads (${store.threads.length})`}
          </button>
        ))}
      </fieldset>

      <div className="df-glance-workspace">
        <div className="df-glance-primary">
          {view === 'chat' ? (
            <>
              <div
                className="df-glance-toolbar"
                role="toolbar"
                aria-label="Model and search controls"
              >
                <div className="df-glance-toolbar__group">
                  <button
                    type="button"
                    className="df-glance-chip"
                    aria-pressed={store.prefs.modelMode === 'deep'}
                    disabled={!relay.enabled || !relay.deepMode}
                    title={
                      relay.enabled && relay.deepMode
                        ? 'Toggle Flash / Pro deep reasoning'
                        : geminiDisabledTip
                    }
                    onClick={() =>
                      commit((prev) => ({
                        ...prev,
                        prefs: {
                          ...prev.prefs,
                          modelMode: prev.prefs.modelMode === 'deep' ? 'fast' : 'deep',
                        },
                      }))
                    }
                  >
                    <Icon name="sparkles" size={12} />{' '}
                    {store.prefs.modelMode === 'deep' ? 'Pro' : 'Flash'}
                  </button>
                  <button
                    type="button"
                    className="df-glance-chip"
                    aria-pressed={store.prefs.webSearch === 'on'}
                    disabled={privacyActive || !relay.enabled || !relay.searchGrounding}
                    title={
                      privacyActive
                        ? 'Web Search is disabled while Privacy Curtain is active'
                        : !relay.enabled || !relay.searchGrounding
                          ? geminiDisabledTip
                          : 'Cycle Web Search grounding (Auto / On / Off)'
                    }
                    onClick={() => {
                      const next =
                        store.prefs.webSearch === 'auto'
                          ? 'on'
                          : store.prefs.webSearch === 'on'
                            ? 'off'
                            : 'auto';
                      commit((prev) => ({
                        ...prev,
                        prefs: { ...prev.prefs, webSearch: next },
                      }));
                    }}
                  >
                    <Icon name="globe" size={12} /> Web:{' '}
                    {privacyActive ? 'Off' : store.prefs.webSearch}
                  </button>
                  <button
                    type="button"
                    className={
                      liveState !== 'closed'
                        ? 'df-glance-chip df-glance-chip--live-active'
                        : 'df-glance-chip'
                    }
                    aria-pressed={liveState !== 'closed'}
                    disabled={privacyActive || !relay.enabled || !relay.liveVoice}
                    title={
                      privacyActive
                        ? 'Live Voice is disabled while Privacy Curtain is active'
                        : !relay.enabled || !relay.liveVoice
                          ? geminiDisabledTip
                          : 'Start read-only Gemini Live voice conversation'
                    }
                    onClick={() => toggleLiveVoice()}
                  >
                    <Icon name="audio-lines" size={12} />{' '}
                    {liveState === 'closed' ? 'Live' : 'End Live'}
                  </button>
                </div>
                {!relay.enabled && relay.checked ? (
                  relay.localSetupAllowed ? (
                    <button
                      type="button"
                      className="df-glance-chip df-glance-chip--accent"
                      onClick={() => setView('memory')}
                    >
                      <span>Connect Gemini</span>
                      <ServiceLogo id="gemini" size={13} />
                    </button>
                  ) : (
                    <a
                      className="df-glance-chip df-glance-chip--link df-glance-chip--accent"
                      href="/admin"
                    >
                      <span>Connect Gemini →</span>
                      <ServiceLogo id="gemini" size={13} />
                    </a>
                  )
                ) : null}
              </div>

              {liveState !== 'closed' ? (
                <div className="df-glance-live-hud" role="status">
                  <div className="df-glance-row">
                    <span className="df-glance-live-pill">
                      <span className="df-glance-live-dot" aria-hidden="true" />
                      Gemini Live ·{' '}
                      {liveState === 'connecting'
                        ? 'Connecting…'
                        : liveState === 'speaking'
                          ? 'Speaking'
                          : 'Listening'}
                    </span>
                    <div className="df-glance-toolbar__group">
                      <div className="df-glance-vol-wrap">
                        <Icon name={store.prefs.volume > 0 ? 'volume-2' : 'volume-x'} size={13} />
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          className="df-glance-vol-slider df-glance-vol-slider--compact"
                          aria-label="Gemini Live volume"
                          title={`Live volume: ${Math.round(store.prefs.volume * 100)}%`}
                          value={Math.round(store.prefs.volume * 100)}
                          onChange={(e) => handleVolumeChange(Number(e.target.value) / 100)}
                        />
                      </div>
                      <button
                        type="button"
                        className="df-glance-chip"
                        aria-pressed={liveMuted}
                        onClick={() => {
                          const next = !liveMuted;
                          liveRef.current?.setMuted(next);
                          setLiveMuted(next);
                        }}
                      >
                        {liveMuted ? 'Unmute' : 'Mute'}
                      </button>
                      {liveTurns.length > 0 ? (
                        <button
                          type="button"
                          className="df-glance-chip"
                          onClick={() => {
                            const msgs: GlanceMessage[] = [];
                            for (const t of liveTurns) {
                              if (t.userText) {
                                msgs.push({
                                  id: makeGlanceId('u'),
                                  role: 'user',
                                  text: t.userText,
                                  timestamp: Date.now(),
                                });
                              }
                              if (t.modelText) {
                                msgs.push({
                                  id: makeGlanceId('a'),
                                  role: 'assistant',
                                  text: t.modelText,
                                  timestamp: Date.now(),
                                  model: 'gemini-live',
                                });
                              }
                            }
                            if (msgs.length > 0) {
                              appendMessages(msgs, 'Live voice call');
                              setLiveTurns([]);
                              showToast('Saved Live Call transcript to chat');
                            }
                          }}
                        >
                          Save transcript
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="df-glance-chip"
                        onClick={() => toggleLiveVoice()}
                      >
                        Hang up
                      </button>
                    </div>
                  </div>
                  <div className="df-glance-live-bars" aria-hidden="true">
                    {(
                      [
                        ['bar-1', 0.55],
                        ['bar-2', 0.85],
                        ['bar-3', 1],
                        ['bar-4', 0.9],
                        ['bar-5', 0.7],
                        ['bar-6', 0.95],
                        ['bar-7', 0.6],
                      ] as const
                    ).map(([barId, weight]) => (
                      <span
                        key={barId}
                        style={{
                          transform: `scaleY(${Math.max(0.22, Math.min(1, liveLevel * weight * 1.4))})`,
                        }}
                      />
                    ))}
                  </div>
                  {dictating !== null ? (
                    <>
                      <GlanceDictationPanel
                        kind={dictating}
                        connecting={liveState === 'connecting'}
                        words={liveUserCaption || (liveTurns.at(-1)?.userText ?? '')}
                        saved={dictated}
                      />
                      {liveModelCaption ? (
                        <div className="df-bento-muted">Glance: {liveModelCaption}</div>
                      ) : null}
                    </>
                  ) : liveUserCaption || liveModelCaption ? (
                    <div className="df-bento-muted">
                      {liveUserCaption ? <div>You: {liveUserCaption}</div> : null}
                      {liveModelCaption ? <div>Glance: {liveModelCaption}</div> : null}
                    </div>
                  ) : (
                    <div className="df-bento-muted">
                      Read-only voice mode · Captions stay ephemeral unless you save transcript.
                    </div>
                  )}
                </div>
              ) : null}

              <div ref={bodyRef} className="df-glance-body" aria-live="polite">
                {(activeThread?.messages.length ?? 0) === 0 ? (
                  <div className="df-glance-msg df-glance-msg--assistant">
                    <SafeMarkdown content={greetingText} />
                  </div>
                ) : null}

                {activeThread?.messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={
                      msg.role === 'user'
                        ? 'df-glance-msg df-glance-msg--user'
                        : 'df-glance-msg df-glance-msg--assistant'
                    }
                  >
                    {msg.attachments && msg.attachments.length > 0 ? (
                      <div className="df-glance-sources">
                        {msg.attachments.map((att) => (
                          <span
                            key={`${att.name}-${att.mimeType}`}
                            className="df-glance-source-pill"
                          >
                            <Icon name="paperclip" size={11} /> {att.name}
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {msg.role === 'assistant' && !msg.text ? (
                      <output className="df-glance-typing" aria-label="Glance is thinking">
                        <span />
                        <span />
                        <span />
                      </output>
                    ) : msg.role === 'user' ? (
                      msg.text
                    ) : (
                      <SafeMarkdown content={msg.text} />
                    )}

                    {msg.role === 'assistant' && msg.text ? (
                      <>
                        <GlanceMessageExtras
                          messageId={msg.id}
                          {...(msg.citations ? { citations: msg.citations } : {})}
                          {...(msg.drafts ? { drafts: msg.drafts } : {})}
                          {...(msg.actionPills ? { actionPills: msg.actionPills } : {})}
                          {...(msg.appChoice ? { appChoice: msg.appChoice } : {})}
                          {...(msg.proposals ? { proposals: msg.proposals } : {})}
                          {...(msg.externalProposals
                            ? { externalProposals: msg.externalProposals }
                            : {})}
                          {...(msg.undoEntries ? { undoEntries: msg.undoEntries } : {})}
                          {...(msg.followUps ? { followUps: msg.followUps } : {})}
                          {...(msg.sources ? { sources: msg.sources } : {})}
                          calendarEvents={hubSnapshot?.events ?? []}
                          {...(hubSnapshot?.sources ? { hubSources: hubSnapshot.sources } : {})}
                          privacyCurtain={privacyActive}
                          onApproveProposal={handleApproveProposal}
                          onDismissProposal={handleDismissProposal}
                          onEditExternalProposal={handleEditExternalProposal}
                          onApproveExternalProposal={handleApproveExternalProposal}
                          onCancelExternalProposal={handleCancelExternalProposal}
                          onDirtyProposalChange={handleDirtyProposalChange}
                          onUndoEntry={handleUndoEntry}
                          onSaveDraftNote={(draft: GlanceDraft) => {
                            commit(
                              (prev) => ({
                                ...prev,
                                notes: [
                                  {
                                    id: makeGlanceId('note'),
                                    text: `${draft.subject}: ${draft.body}`.slice(0, 400),
                                    done: false,
                                    createdAt: Date.now(),
                                  },
                                  ...prev.notes,
                                ].slice(0, 60),
                              }),
                              { sync: true },
                            );
                            handleCreateNotebookPage(draft.subject || 'Glance Draft', draft.body);
                          }}
                          onOpenNotebookPage={handleOpenNotebookPage}
                          onSwitchHubTab={handleSwitchHubTab}
                          onChooseAppMode={(messageId, appId, mode) => {
                            const app = getGlanceAppById(appId);
                            if (!app) return;
                            launchGlanceApp(app, mode);
                            commit(
                              (prev) => ({
                                ...prev,
                                prefs: {
                                  ...prev.prefs,
                                  appLaunchPrefs: {
                                    ...prev.prefs.appLaunchPrefs,
                                    [app.id]: mode,
                                  },
                                },
                                threads: prev.threads.map((th) =>
                                  th.id !== prev.activeThreadId
                                    ? th
                                    : {
                                        ...th,
                                        messages: th.messages.map((m) =>
                                          m.id === messageId && m.appChoice
                                            ? { ...m, appChoice: { ...m.appChoice, chosen: mode } }
                                            : m,
                                        ),
                                      },
                                ),
                              }),
                              { sync: true },
                            );
                            flashGlanceMood('happy', 1100);
                            showToast(
                              `Opening ${app.name} (${mode === 'desktop' ? 'Desktop' : 'Web'} saved)`,
                            );
                          }}
                          onLaunchAppPill={(appId, mode) => {
                            const app = getGlanceAppById(appId);
                            if (!app) return;
                            launchGlanceApp(app, mode);
                            showToast(`Launching ${app.name}…`);
                          }}
                          onRunFollowUp={(p) => void sendPrompt(p)}
                        />
                        <div className="df-glance-msg__meta">
                          <span>
                            {msg.model ?? 'Glance'}
                            {msg.grounded ? ' · Grounded' : ''}
                          </span>
                          <div className="df-glance-msg__meta-btns">
                            <button
                              type="button"
                              className="df-glance-chip"
                              aria-label="Copy message"
                              onClick={() => {
                                void navigator.clipboard
                                  ?.writeText(msg.text)
                                  .then(() => showToast('Copied response'));
                              }}
                            >
                              Copy
                            </button>
                            <button
                              type="button"
                              className="df-glance-chip"
                              aria-label="Save reply as task"
                              title="Save reply as task"
                              onClick={() => {
                                const title = msg.text
                                  .replace(/[#*_`]/g, '')
                                  .split('\n')[0]
                                  ?.trim()
                                  .slice(0, 140);
                                if (!title) return;
                                commit((prev) => ({
                                  ...prev,
                                  tasks: [
                                    {
                                      id: makeGlanceTaskId(),
                                      text: title,
                                      priority: 'normal',
                                      done: false,
                                      createdAt: Date.now(),
                                    },
                                    ...prev.tasks,
                                  ],
                                }));
                                showToast('Saved reply as task');
                              }}
                            >
                              + Task
                            </button>
                            {!privacyActive ? (
                              <button
                                type="button"
                                className="df-glance-chip"
                                aria-label={
                                  speech?.key === msg.id
                                    ? 'Stop reading message aloud'
                                    : 'Read message aloud'
                                }
                                onClick={() => {
                                  if (speech?.key === msg.id) {
                                    stopGlanceSpeech();
                                    setSpeech(null);
                                  } else speakReply(msg.text, false, true, msg.id);
                                }}
                              >
                                {speech?.key === msg.id ? 'Stop' : 'Speak'}
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </>
                    ) : null}
                  </div>
                ))}
              </div>

              <section className="df-glance-chips" aria-label="Suggested prompts">
                {suggestionChips.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    className="df-glance-chip"
                    onClick={() => void sendPrompt(chip)}
                  >
                    {chip}
                  </button>
                ))}
              </section>

              {interimText || speech ? (
                <div className="df-glance-interim" role="status">
                  <span>
                    {interimText ||
                      (speaking ? 'Glance is speaking…' : 'Getting ready to read aloud…')}
                  </span>
                  <button
                    type="button"
                    className="df-glance-chip"
                    onClick={() => {
                      if (listening) void toggleVoiceInput();
                      stopGlanceSpeech();
                      setSpeech(null);
                      setInterimText('');
                    }}
                  >
                    Stop
                  </button>
                </div>
              ) : null}

              {attachments.length > 0 ? (
                <div className="df-glance-attachments">
                  {attachments.map((att) => (
                    <span
                      key={`${att.name}-${att.data.slice(0, 16)}`}
                      className="df-glance-attach-chip"
                    >
                      {att.mimeType.startsWith('image/') ? (
                        <img src={`data:${att.mimeType};base64,${att.data}`} alt="" />
                      ) : (
                        <Icon name="paperclip" size={12} />
                      )}
                      <span>{att.name}</span>
                      <button
                        type="button"
                        className="df-ws-icon-btn"
                        aria-label={`Remove ${att.name}`}
                        onClick={() => setAttachments((prev) => prev.filter((x) => x !== att))}
                      >
                        <Icon name="x" size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="df-glance-composer-wrap">
                {slashMatches.length > 0 ? (
                  <div className="df-glance-slash-list" role="listbox" aria-label="Slash commands">
                    {slashMatches.map((m, idx) => (
                      <button
                        key={m.cmd}
                        type="button"
                        role="option"
                        aria-selected={idx === Math.min(cmdIndex, slashMatches.length - 1)}
                        className="df-glance-slash-item"
                        onClick={() => pickSlashCommand(m.cmd)}
                      >
                        <strong>{m.cmd.trim()}</strong>
                        <span>{m.desc}</span>
                      </button>
                    ))}
                  </div>
                ) : null}

                <form className="df-glance-composer" onSubmit={handleSubmit}>
                  <input
                    ref={fileInputRef}
                    type="file"
                    hidden
                    multiple
                    accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.txt,.md,.csv,.json"
                    onChange={(ev) => {
                      if (ev.target.files?.length) {
                        void addFilesAsAttachments(ev.target.files);
                        ev.target.value = '';
                      }
                    }}
                  />
                  <button
                    type="button"
                    className={
                      listening ? 'df-ws-icon-btn df-glance-mic--active' : 'df-ws-icon-btn'
                    }
                    aria-label={listening ? 'Stop voice input' : 'Speak to Glance'}
                    aria-pressed={listening}
                    title={listening ? 'Stop listening' : 'Speak to Glance (or hold Alt+G)'}
                    disabled={privacyActive}
                    onClick={() => void toggleVoiceInput()}
                  >
                    <Icon name={listening ? 'mic-off' : 'mic'} size={15} />
                  </button>
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label="Attach image, PDF, or text file"
                    title={
                      relay.vision
                        ? 'Attach file or drop/paste screenshot'
                        : 'Attach file (connect Gemini to enable vision & document analysis)'
                    }
                    disabled={privacyActive || !relay.vision || attachments.length >= 4}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Icon name="paperclip" size={15} />
                  </button>
                  <input
                    ref={inputRef}
                    type="text"
                    className="df-glance-input"
                    aria-label="Message Glance"
                    placeholder={
                      privacyActive
                        ? 'Privacy Curtain active — Hub & history withheld…'
                        : 'Ask Glance, drop a file, or type /…'
                    }
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      setCmdIndex(0);
                    }}
                    onKeyDown={handleInputKeyDown}
                    onPaste={(ev) => {
                      const files = Array.from(ev.clipboardData.files ?? []);
                      if (files.length > 0) {
                        ev.preventDefault();
                        void addFilesAsAttachments(files);
                      }
                    }}
                  />
                  {streaming ? (
                    <button
                      type="button"
                      className="df-ws-action-btn"
                      onClick={() => cancelInFlight()}
                    >
                      Stop
                    </button>
                  ) : (
                    <button
                      type="submit"
                      className="df-ws-action-btn df-ws-action-btn--primary"
                      aria-label="Send message"
                    >
                      <Icon name="send" size={14} />
                    </button>
                  )}
                </form>
              </div>
            </>
          ) : view === 'tools' ? (
            <GlanceToolsPanel
              subTab={toolsSubTab}
              onChangeSubTab={setToolsSubTab}
              privacyCurtain={privacyActive}
              tasksStatus={tasksStatus}
              tasks={tasks}
              waitingOn={store.waitingOn}
              timers={store.timers}
              notes={store.notes}
              routines={store.routines}
              agenda={store.agenda}
              googleCalendarConnected={google.connected && google.calendar}
              nowTick={nowTick}
              onAddTask={(task) => commit((prev) => ({ ...prev, tasks: [task, ...prev.tasks] }))}
              onToggleTask={(taskId) =>
                commit((prev) => ({
                  ...prev,
                  tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, done: !t.done } : t)),
                }))
              }
              onDeleteTask={(taskId) =>
                commit((prev) => ({
                  ...prev,
                  tasks: prev.tasks.filter((t) => t.id !== taskId),
                }))
              }
              onAddWaitingOn={(item) =>
                commit((prev) => ({ ...prev, waitingOn: [item, ...prev.waitingOn].slice(0, 60) }), {
                  sync: true,
                })
              }
              onToggleWaitingOn={(waitId) =>
                commit(
                  (prev) => ({
                    ...prev,
                    waitingOn: prev.waitingOn.map((item) =>
                      item.id === waitId
                        ? {
                            ...item,
                            status:
                              item.status === 'open' ? ('resolved' as const) : ('open' as const),
                            updatedAt: Date.now(),
                          }
                        : item,
                    ),
                  }),
                  { sync: true },
                )
              }
              onDeleteWaitingOn={(waitId) =>
                commit(
                  (prev) => ({
                    ...prev,
                    waitingOn: prev.waitingOn.filter((item) => item.id !== waitId),
                    tombstones: { ...prev.tombstones, [waitId]: Date.now() },
                  }),
                  { sync: true },
                )
              }
              onCancelTimer={(timerId) =>
                commit((prev) => ({
                  ...prev,
                  timers: prev.timers.filter((t) => t.id !== timerId),
                }))
              }
              onAddNote={(note) =>
                commit((prev) => ({ ...prev, notes: [note, ...prev.notes].slice(0, 60) }), {
                  sync: true,
                })
              }
              onToggleNote={(noteId) =>
                commit(
                  (prev) => ({
                    ...prev,
                    notes: prev.notes.map((n) =>
                      n.id === noteId ? { ...n, done: !n.done, updatedAt: Date.now() } : n,
                    ),
                  }),
                  { sync: true },
                )
              }
              onDeleteNote={(noteId) =>
                commit(
                  (prev) => ({
                    ...prev,
                    notes: prev.notes.filter((n) => n.id !== noteId),
                    tombstones: { ...prev.tombstones, [noteId]: Date.now() },
                  }),
                  { sync: true },
                )
              }
              onRunRoutine={(routine) => {
                const summary = runRoutine(routine);
                appendMessages([
                  {
                    id: makeGlanceId('a'),
                    role: 'assistant',
                    text: summary,
                    timestamp: Date.now(),
                  },
                ]);
              }}
              onDeleteRoutine={(routineId) =>
                commit((prev) => ({
                  ...prev,
                  routines: prev.routines.filter((r) => r.id !== routineId),
                }))
              }
              onAddAgenda={(item) =>
                commit((prev) => ({ ...prev, agenda: [item, ...prev.agenda].slice(0, 120) }))
              }
              onImportAgenda={(items) =>
                commit((prev) => ({ ...prev, agenda: [...items, ...prev.agenda].slice(0, 120) }))
              }
              onDeleteAgenda={(id) =>
                commit((prev) => ({ ...prev, agenda: prev.agenda.filter((a) => a.id !== id) }))
              }
              onSyncGoogleCalendar={() => {
                void refreshRailSnapshot(true);
                showToast('Syncing Google Calendar…');
              }}
            />
          ) : view === 'wearable' ? (
            WearablePanel ? (
              <WearablePanel
                key={taskScope}
                accountScope={taskScope}
                signedIn={Boolean(getAccessToken())}
                accessToken={getAccessToken()}
                privacyCurtain={privacyActive}
                entries={entries}
                loadSnapshot={refreshRailSnapshot}
                facts={store.facts}
                waitingOn={store.waitingOn}
                tasksGateway={{
                  read: () => taskPort.read(),
                  run: async (command, opId) => {
                    await tasksStoreFor(taskScope).run(command, opId);
                  },
                }}
                notebookGateway={{
                  listPages: async () => {
                    const pages = await contentClient().request<
                      readonly {
                        readonly id: string;
                        readonly title: string;
                        readonly deletedAt: number | null;
                      }[]
                    >('pages-list', { scope: taskScope });
                    return pages
                      .filter((p) => p.deletedAt === null)
                      .map((p) => ({ id: p.id, title: p.title }));
                  },
                  createPage: async (input) => {
                    const mod = await import('./glanceNotebookWrite');
                    return mod.createGlanceNotebookPage({
                      scope: taskScope,
                      title: input.title,
                      body: input.body,
                      ...(input.tags ? { tags: input.tags } : {}),
                    });
                  },
                }}
                onSpeakText={(spoken, onDeviceOnly) =>
                  speakReply(spoken, false, true, null, onDeviceOnly)
                }
                onStopSpeech={() => {
                  stopGlanceSpeech();
                  setSpeech(null);
                }}
                onStopReady={setWearableStop}
                onStartFocusTimer={(durationMin, label, endsAtMs) =>
                  commit((prev) => ({
                    ...prev,
                    timers: [
                      {
                        id: makeGlanceId('timer'),
                        label,
                        durationSec: durationMin * 60,
                        endsAt: endsAtMs,
                        createdAt: Date.now(),
                      },
                      ...prev.timers,
                    ].slice(0, 20),
                  }))
                }
                onOpenNotebookPage={handleOpenNotebookPage}
                onSwitchHubTab={handleSwitchHubTab}
              />
            ) : (
              <div className="df-glance-body df-bento-muted">Loading Voice &amp; glasses…</div>
            )
          ) : view === 'memory' ? (
            <GlanceMemoryPanel
              prefs={store.prefs}
              facts={store.facts}
              patternSummary={patternSummary}
              anomalies={anomalies}
              wearableEnabled={isWearableEnabled(taskScope)}
              onOpenWearable={() => setView('wearable')}
              recommendedSite={recommendedSite}
              relay={relay}
              google={google}
              signedIn={Boolean(getAccessToken())}
              speechRecognitionSupported={getSpeechRecognitionCtor() !== null}
              privacyCurtain={privacyActive}
              syncStatus={syncStatus}
              onUpdatePrefs={(patch: Partial<GlancePrefs>, sync = false) =>
                commit((prev) => ({ ...prev, prefs: { ...prev.prefs, ...patch } }), { sync })
              }
              onChangeVolume={handleVolumeChange}
              onPreviewVoice={() =>
                speakReply(
                  `Hello, I am Glance speaking with the ${store.prefs.ttsVoice} voice.`,
                  false,
                  true,
                )
              }
              onAddFact={(category: GlanceFactCategory, text: string) =>
                commit(
                  (prev) => ({
                    ...prev,
                    facts: [
                      {
                        id: makeGlanceId('fact'),
                        category,
                        text,
                        createdAt: Date.now(),
                        updatedAt: Date.now(),
                      },
                      ...prev.facts,
                    ].slice(0, 60),
                  }),
                  { sync: true },
                )
              }
              onDeleteFact={(factId) =>
                commit(
                  (prev) => ({
                    ...prev,
                    facts: prev.facts.filter((f) => f.id !== factId),
                    tombstones: { ...prev.tombstones, [factId]: Date.now() },
                  }),
                  { sync: true },
                )
              }
              onSyncNow={() => void runCloudSync('push')}
              onConnectLocalGemini={async (apiKey) => {
                const res = await configureLocalGemini({
                  geminiApiKey: apiKey,
                  voice: store.prefs.ttsVoice,
                  verify: true,
                });
                if (!res.ok) {
                  showToast(res.error);
                  return;
                }
                showToast('Local Gemini connected!');
                void probeGlanceRelay().then(setRelay);
              }}
              onClearLocalGemini={async () => {
                await configureLocalGemini({ clear: true });
                showToast('Cleared local Gemini override');
                void probeGlanceRelay().then(setRelay);
              }}
              onConnectGoogle={async () => {
                const res = await startGoogleConnect(getAccessToken(), {
                  calendar: true,
                  gmail: true,
                  drive: false,
                  classroom: false,
                  returnTo: 'glance',
                });
                if (res.authUrl) {
                  window.location.href = res.authUrl;
                } else {
                  showToast(res.error ?? 'Could not start Google Workspace sign-in.');
                }
              }}
              onSyncGoogle={() => {
                void refreshRailSnapshot(true);
                showToast('Synced Google Calendar & Gmail');
              }}
              onDisconnectGoogle={async () => {
                const ok = await disconnectGoogle(getAccessToken());
                if (ok) {
                  setGoogle({ ...INITIAL_GOOGLE_STATUS, checked: true, configured: true });
                  clearHubSnapshotCache();
                  setHubSnapshot(null);
                  showToast('Disconnected Google Workspace');
                } else {
                  showToast('Could not disconnect Google Workspace');
                }
              }}
              onPinRecommendedSite={(name) => {
                const pinned = handlePinSite(name);
                if (pinned) {
                  commit((prev) => ({
                    ...prev,
                    patterns: recordQueryInterest(prev.patterns, name, 'searches', false),
                  }));
                }
              }}
              onClearChat={() => {
                commit((prev) => ({
                  ...prev,
                  threads: prev.threads.map((t) =>
                    t.id === prev.activeThreadId
                      ? { ...t, messages: [], updatedAt: Date.now() }
                      : t,
                  ),
                }));
                showToast('Glance chat cleared');
              }}
              onResetPatterns={() => {
                commit((prev) => ({ ...prev, patterns: defaultGlancePatterns() }));
                showToast('Learned patterns reset');
              }}
            />
          ) : (
            <div className="df-glance-body">
              <div className="df-glance-row">
                <input
                  type="search"
                  className="df-glance-input"
                  aria-label="Search conversation threads"
                  placeholder="Filter threads & history…"
                  value={threadSearch}
                  onChange={(e) => setThreadSearch(e.target.value)}
                />
                <button
                  type="button"
                  className="df-ws-action-btn df-ws-action-btn--primary"
                  onClick={() => {
                    const fresh = createGlanceThread('New chat', []);
                    commit((prev) => ({
                      ...prev,
                      activeThreadId: fresh.id,
                      threads: [fresh, ...prev.threads].slice(0, 24),
                    }));
                    setView('chat');
                  }}
                >
                  New
                </button>
              </div>
              {filteredThreads.map((th) => {
                const isActive = th.id === store.activeThreadId;
                return (
                  <div
                    key={th.id}
                    className={
                      isActive ? 'df-glance-card df-glance-card--active' : 'df-glance-card'
                    }
                  >
                    <div className="df-glance-row">
                      <button
                        type="button"
                        className="df-glance-toast__btn"
                        onClick={() => {
                          commit((prev) => ({ ...prev, activeThreadId: th.id }));
                          setView('chat');
                        }}
                      >
                        <strong>
                          {th.pinned ? '📌 ' : ''}
                          {th.title}
                        </strong>
                        <div className="df-bento-muted">
                          {th.messages.length} msgs ·{' '}
                          {formatShortDateTime(new Date(th.updatedAt).toISOString(), nowTick)}
                        </div>
                      </button>
                      <div className="df-glance-toolbar__group">
                        <button
                          type="button"
                          className="df-ws-icon-btn"
                          aria-pressed={th.pinned}
                          aria-label={th.pinned ? `Unpin ${th.title}` : `Pin ${th.title}`}
                          title={th.pinned ? 'Unpin thread' : 'Pin thread'}
                          onClick={() =>
                            commit((prev) => ({
                              ...prev,
                              threads: prev.threads.map((x) =>
                                x.id === th.id ? { ...x, pinned: !x.pinned } : x,
                              ),
                            }))
                          }
                        >
                          <Icon name="pin" size={13} />
                        </button>
                        <button
                          type="button"
                          className="df-ws-icon-btn"
                          aria-label={`Copy ${th.title} as Markdown`}
                          title="Copy Markdown"
                          onClick={() => {
                            const md = exportThreadMarkdown(th);
                            void navigator.clipboard
                              ?.writeText(md)
                              .then(() => showToast('Copied thread Markdown'));
                          }}
                        >
                          <Icon name="copy" size={13} />
                        </button>
                        {store.threads.length > 1 ? (
                          <button
                            type="button"
                            className="df-ws-icon-btn"
                            aria-label={`Delete thread ${th.title}`}
                            title="Delete thread"
                            onClick={() =>
                              commit((prev) => {
                                const remaining = prev.threads.filter((x) => x.id !== th.id);
                                return {
                                  ...prev,
                                  threads: remaining,
                                  activeThreadId:
                                    prev.activeThreadId === th.id
                                      ? (remaining[0]?.id ?? prev.activeThreadId)
                                      : prev.activeThreadId,
                                };
                              })
                            }
                          >
                            <Icon name="trash-2" size={13} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
              {activeThread ? (
                <div className="df-glance-memory-footer">
                  <button
                    type="button"
                    className="df-ws-action-btn"
                    onClick={() => {
                      downloadThreadMarkdown(activeThread);
                      showToast('Downloaded thread Markdown');
                    }}
                  >
                    <Icon name="download" size={13} /> Export active (.md)
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {showRail ? (
          <GlanceRail
            snapshot={hubSnapshot}
            loading={railLoading}
            privacyCurtain={privacyActive}
            tasks={tasks}
            waitingOn={store.waitingOn}
            timers={store.timers}
            nowTick={nowTick}
            onRefreshHub={() => void refreshRailSnapshot(true)}
            onPrepMeeting={(ev) => void handlePrepMeeting(ev)}
            onToggleTask={(taskId) =>
              commit((prev) => ({
                ...prev,
                tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, done: !t.done } : t)),
              }))
            }
            onToggleWaitingOn={(waitId) =>
              commit(
                (prev) => ({
                  ...prev,
                  waitingOn: prev.waitingOn.map((w) =>
                    w.id === waitId
                      ? {
                          ...w,
                          status: w.status === 'open' ? ('resolved' as const) : ('open' as const),
                          updatedAt: Date.now(),
                        }
                      : w,
                  ),
                }),
                { sync: true },
              )
            }
            onCancelTimer={(timerId) =>
              commit((prev) => ({
                ...prev,
                timers: prev.timers.filter((tm) => tm.id !== timerId),
              }))
            }
            onRunQuickAction={(prompt) => void sendPrompt(prompt)}
          />
        ) : null}
      </div>
    </section>
  );

  if (typeof document === 'undefined') return panel;
  return createPortal(panel, presence.anchorEl ?? document.body);
}
