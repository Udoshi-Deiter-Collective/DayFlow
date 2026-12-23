import { type FormEvent, type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { contentClient } from '../../content-host/content-client';
import { useDispatch, useDispatchUnknown } from '../actions/ActionDispatchProvider';
import { fetchLiveMarketSnapshot, formatSpotDelta, formatSpotPrice } from '../api/marketApi';
import { formatWeatherTemp } from '../api/newsApi';
import { findUpNextEvent, type HubCalendarEvent } from '../hub/hubApi';
import { loadQuickAdd } from '../notebook/editor/quickAddLoader';
import { useScenarios } from '../scenarios/scenariosStore';
import { accountScope, GUEST_SCOPE } from '../state/accountScope';
import type { AppearanceMode } from '../state/appearanceBridge';
import { useAuth } from '../state/authStore';
import { useBoard } from '../state/boardStore';
import { STORAGE_KEYS, workspaceStorage } from '../state/storage';
import { createTaskActions } from '../tasks/taskActions';
import { tasksStoreFor, useTasks } from '../tasks/tasksStore';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import { GlanceMessageExtras } from './GlanceCards';
import { GlanceRail } from './GlanceRail';
import {
  applyModelActions,
  applyUndoEntry,
  executeApprovedProposal,
  type GlanceActionHandlers,
  parseTimerTarget,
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
  speakGlanceText,
  stopGlanceSpeech,
  streamGlanceChat,
} from './glanceApi';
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
import { buildMeetingPrepDossier } from './glanceMeetingPrep';
import {
  createGlanceThread,
  exportThreadMarkdown,
  GEMINI_VOICE_OPTIONS,
  GLANCE_FACT_CATEGORIES,
  type GlanceExternalProposal,
  type GlanceFactCategory,
  type GlanceMessage,
  type GlancePersistedStore,
  type GlanceRoutine,
  type GlanceSttMode,
  type GlanceTask,
  type GlanceVoiceId,
  loadGlanceStore,
  makeGlanceId,
  normalizeGlanceStore,
  saveGlanceStore,
} from './glanceStore';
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

const MAX_DONE_SHOWN = 10;

export interface GlanceDrawerProps {
  readonly open: boolean;
  readonly initialCommand?: string | null;
  readonly onConsumeInitialCommand?: () => void;
  readonly onClose: () => void;
  readonly appearance: AppearanceMode;
  readonly onToggleAppearance: () => void;
}

type GlanceView = 'chat' | 'tools' | 'memory' | 'threads';

const SLASH_COMMANDS = [
  { cmd: '/brief', desc: 'Chief-of-Staff briefing across Hub, tasks & watches' },
  { cmd: '/prep', desc: '60-second Meeting Prep Dossier for your next meeting' },
  { cmd: '/inbox', desc: 'Triage live unread Gmail & Outlook email headers' },
  { cmd: '/next', desc: 'Show up-next meeting, Join link & 14-day schedule' },
  { cmd: '/due', desc: 'List upcoming Canvas LMS & Google Classroom deadlines' },
  { cmd: '/prs', desc: 'Inspect GitHub PR review requests & notifications' },
  { cmd: '/weather', desc: 'Current local weather & forecast' },
  { cmd: '/markets', desc: 'Reference market snapshot' },
  { cmd: '/work', desc: 'Switch to Work scenario' },
  { cmd: '/personal', desc: 'Switch to Personal scenario' },
  { cmd: '/school', desc: 'Switch to School scenario' },
  { cmd: '/all', desc: 'Show ALL scenarios' },
  { cmd: '/task ', desc: 'Add a task (e.g. /task Renew passport)' },
  { cmd: '/wait ', desc: 'Track a Waiting-On item (e.g. /wait Alex | Q3 deck)' },
  { cmd: '/timer ', desc: 'Start a timer (e.g. /timer 15m focus)' },
  { cmd: '/schedule ', desc: 'Add a local agenda item (e.g. /schedule Standup 10am)' },
  { cmd: '/remember ', desc: 'Save a long-term memory fact' },
  { cmd: '/note ', desc: 'Save a quick note' },
  { cmd: '/focus', desc: 'Apply Focus tuning preset' },
  { cmd: '/privacy', desc: 'Toggle Privacy Curtain (P)' },
  { cmd: '/new', desc: 'Start a fresh chat thread' },
  { cmd: '/help', desc: 'List Glance commands' },
] as const;

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as Record<string, unknown>;
  const ctor = win['SpeechRecognition'] ?? win['webkitSpeechRecognition'];
  return typeof ctor === 'function' ? (ctor as new () => SpeechRecognitionLike) : null;
}

function formatRemainingSec(endsAt: number, now: number): string {
  const rem = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const h = Math.floor(rem / 3600);
  const m = Math.floor((rem % 3600) / 60);
  const s = rem % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Lazy-loaded Glance AI Assistant drawer (Glance 2.0 Phase 1).
 * Enforces untrusted-input tool policy, Privacy Curtain allowlist + instant kill,
 * account/generation fencing, bounded Hub hydration, and pure-React hardened Markdown.
 */
export function GlanceDrawer({
  open,
  initialCommand,
  onConsumeInitialCommand,
  onClose,
  appearance,
  onToggleAppearance,
}: GlanceDrawerProps): JSX.Element | null {
  const { getAccessToken, account } = useAuth();
  const { state: boardState, entries, focusedEntry, hubSignals, weather } = useBoard();
  const dispatch = useDispatch();
  const dispatchUnknown = useDispatchUnknown();
  const { state: scenarioState, toggleScenario, filterEntries } = useScenarios();

  const [store, setStore] = useState<GlancePersistedStore>(() => loadGlanceStore());
  const [view, setView] = useState<GlanceView>('chat');
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [listening, setListening] = useState(false);
  const [relay, setRelay] = useState<GlanceRelayStatus>(INITIAL_RELAY_STATUS);
  const [google, setGoogle] = useState<GoogleIntegrationStatus>(INITIAL_GOOGLE_STATUS);
  const [newTaskText, setNewTaskText] = useState('');
  const [newWaitPerson, setNewWaitPerson] = useState('');
  const [newWaitItem, setNewWaitItem] = useState('');
  const [newFactText, setNewFactText] = useState('');
  const [newFactCategory, setNewFactCategory] = useState<GlanceFactCategory>('General');
  const [factFilter, setFactFilter] = useState<GlanceFactCategory | 'All'>('All');
  const [threadSearch, setThreadSearch] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [hubSnapshot, setHubSnapshot] = useState<GlanceHubSnapshot | null>(null);
  const [railLoading, setRailLoading] = useState(false);
  const [attachments, setAttachments] = useState<readonly GlanceAttachmentInput[]>([]);
  const [liveState, setLiveState] = useState<LiveVoiceState>('closed');
  const [liveMuted, setLiveMuted] = useState(false);
  const [liveLevel, setLiveLevel] = useState(0);
  const [liveUserCaption, setLiveUserCaption] = useState('');
  const [liveModelCaption, setLiveModelCaption] = useState('');
  const [liveTurns, setLiveTurns] = useState<
    readonly { readonly userText: string; readonly modelText: string }[]
  >([]);
  const [syncStatus, setSyncStatus] = useState<string>('Idle');
  const [localGeminiKey, setLocalGeminiKey] = useState('');
  const [localSetupBusy, setLocalSetupBusy] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const dictationRef = useRef<GeminiDictationHandle | null>(null);
  const liveRef = useRef<GeminiLiveSessionHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cloudRevRef = useRef<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const storeRef = useRef<GlancePersistedStore>(store);
  storeRef.current = store;

  // Tasks live in the shared list, so `store.tasks` is only Glance's old private copy.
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
        // An unapproved device is signed in but still reads the guest copy of Glance's storage.
        legacy: () =>
          (workspaceStorage.getAccountId() === null) === (taskScope === GUEST_SCOPE)
            ? loadGlanceStore().tasks
            : null,
        loadParser: loadQuickAdd,
      }),
    [taskScope],
  );
  useEffect(() => {
    // The list on screen says when storage is unavailable, and every later read tries again.
    void taskPort.read().catch(() => {});
  }, [taskPort]);
  /** The tasks Glance's assistant may see: only the ones added in Glance. */
  const assistantTasks = useCallback(async (): Promise<readonly GlanceTask[]> => {
    try {
      return glanceView((await taskPort.read()).filter(isGlanceTask));
    } catch {
      return tasksRef.current.view.filter(isGlanceTask);
    }
  }, [taskPort]);

  const dirtyProposalIdsRef = useRef<Set<string>>(new Set());

  // Monotonic generation counter to fence async callbacks across account switches and Privacy Curtain toggles.
  const generationRef = useRef(0);
  const accountKeyRef = useRef<string>(
    workspaceStorage.getAccountId() ?? (account.email || 'local'),
  );

  const cancelInFlight = useCallback((): void => {
    generationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    recRef.current?.stop();
    recRef.current = null;
    dictationRef.current?.cancel();
    dictationRef.current = null;
    liveRef.current?.stop();
    liveRef.current = null;
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    stopGlanceSpeech();
    setStreaming(false);
    setListening(false);
    setLiveState('closed');
    setLiveLevel(0);
  }, []);

  const speakReply = useCallback(
    (text: string): void => {
      const s = storeRef.current;
      void speakGlanceText({
        text,
        voice: s.prefs.ttsVoice,
        persona: s.prefs.persona,
        relayTtsEnabled: relay.ttsEnabled,
        privacyCurtain: boardState.tuning.privacy,
        accessToken: getAccessToken(),
      });
    },
    [boardState.tuning.privacy, getAccessToken, relay.ttsEnabled],
  );

  const syncCloud = useCallback(
    async (mode: 'pull' | 'push'): Promise<void> => {
      const token = getAccessToken();
      if (!token || !storeRef.current.prefs.syncEnabled) return;
      const myAcct = accountKeyRef.current;
      setSyncStatus('Syncing…');

      /** Bring in another device's copy. Its tasks go to the shared list, everything else here. */
      const merge = async (memory: Record<string, unknown>): Promise<boolean> => {
        const remote = normalizeGlanceStore(memory);
        await taskPort.applyRemote(remote.tasks, remote.tombstones);
        if (accountKeyRef.current !== myAcct) return false;
        const local = storeRef.current;
        const merged = { ...mergeCloudMemoryIntoStore(local, memory), tasks: local.tasks };
        storeRef.current = merged;
        setStore(merged);
        saveGlanceStore(merged);
        return true;
      };
      // Read from the database, never from the screen: a list that is still loading looks empty,
      // and sending it would erase the tasks of every other device.
      const build = async (): Promise<ReturnType<typeof buildCloudMemoryPayload>> => {
        const own = cloudTasks(await taskPort.read());
        const local = storeRef.current;
        return buildCloudMemoryPayload({
          ...local,
          tasks: own.tasks,
          tombstones: { ...local.tombstones, ...own.tombstones },
        });
      };

      if (mode === 'pull') {
        const fetched = await fetchCloudGlanceMemory(token);
        if (accountKeyRef.current !== myAcct) return;
        if (!fetched.ok) {
          setSyncStatus('Offline');
          return;
        }
        if (fetched.memory && !(await merge(fetched.memory))) return;
        // Only once it is all saved here, or the next push would replace what was missed.
        cloudRevRef.current = fetched.revision;
        setSyncStatus('Synced');
        return;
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
        // Merge remote structured records (tombstone-safe) and retry ONCE with server revision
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
    [getAccessToken, taskPort],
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

  /** Save the changes an updater made to its copy of the tasks to the shared list. */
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
        /** The change comes from the assistant, which only gets the tasks added in Glance. */
        readonly assistant?: boolean;
      },
    ): void => {
      const prev = storeRef.current;
      const { view } = tasksRef.current;
      const before = opts?.assistant ? view.filter(isGlanceTask) : view;
      const edited = updater({ ...prev, tasks: before });
      const next = { ...edited, tasks: prev.tasks };
      storeRef.current = next;
      setStore(next);
      saveGlanceStore(next);
      if (edited.tasks !== before) void saveTaskEdits(before, edited.tasks);
      if (opts?.sync) scheduleCloudPush();
    },
    [saveTaskEdits, scheduleCloudPush],
  );

  /** Load this account's store at once: an edit before the next render must not save the old one. */
  const rehydrate = useCallback((): void => {
    storeRef.current = loadGlanceStore();
    setStore(storeRef.current);
  }, []);

  // Account-scoped rehydration & generation fencing: A -> B -> A safely discards stale callbacks.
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
      } else if (ev.key.startsWith(STORAGE_KEYS.glance)) {
        // Ignore own writes; rehydrate external storage changes if needed.
      }
    });
  }, [cancelInFlight, rehydrate]);

  // Privacy Curtain hard kill: immediately abort streams, stop voice/Live/speech, clear attachments, and invalidate late callbacks.
  const privacyActive = boardState.tuning.privacy;
  useEffect(() => {
    if (privacyActive) {
      cancelInFlight();
      setHubSnapshot(null);
      setAttachments([]);
    }
  }, [cancelInFlight, privacyActive]);

  // Pull & merge encrypted cloud memory once on open when signed in.
  useEffect(() => {
    if (open && store.prefs.syncEnabled && getAccessToken() && cloudRevRef.current === null) {
      void runCloudSync('pull');
    }
  }, [getAccessToken, open, runCloudSync, store.prefs.syncEnabled]);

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

  // Hydrate live context rail whenever expanded modal opens (skipping if Curtain is on).
  const isExpanded = store.prefs.expanded;
  const toggleLayoutMode = useCallback((): void => {
    commit((prev) => {
      const nextExpanded = !prev.prefs.expanded;
      return {
        ...prev,
        prefs: {
          ...prev.prefs,
          expanded: nextExpanded,
          layoutMode: nextExpanded ? 'modal' : 'drawer',
        },
      };
    });
  }, [commit]);
  useEffect(() => {
    if (open && isExpanded && !privacyActive) {
      void refreshRailSnapshot(false);
    }
  }, [isExpanded, open, privacyActive, refreshRailSnapshot]);

  // Wall-clock timer & rail freshness tick while drawer is open.
  const hasActiveTimers = store.timers.length > 0;
  useEffect(() => {
    if (!open || (!hasActiveTimers && !isExpanded)) return;
    const id = setInterval(() => setNowTick(Date.now()), hasActiveTimers ? 1000 : 15_000);
    return () => clearInterval(id);
  }, [hasActiveTimers, isExpanded, open]);

  useEffect(() => {
    if (!open) return;
    if (!relay.checked) {
      void probeGlanceRelay().then(setRelay);
    }
    if (!google.checked) {
      void probeGoogleIntegration(getAccessToken()).then(setGoogle);
    }
  }, [getAccessToken, google.checked, open, relay.checked]);

  const activeThread = useMemo(
    () => store.threads.find((t) => t.id === store.activeThreadId) ?? store.threads[0],
    [store.activeThreadId, store.threads],
  );

  const scopedEntries = useMemo(() => filterEntries(entries), [entries, filterEntries]);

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
            th.messages.length === 0 && titleHint ? titleHint.slice(0, 48) : th.title;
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
        if (step.type === 'switch_scenario') {
          toggleScenario(step.target as 'personal' | 'work' | 'school' | 'all');
        } else if (step.type === 'set_preset') {
          dispatchUnknown(`tune:preset-${step.target}`, { source: 'glance' });
        } else if (step.type === 'toggle_privacy' && !boardState.tuning.privacy) {
          dispatch('privacy:curtain', { source: 'glance' });
        } else if (step.type === 'set_appearance' && appearance !== step.target) {
          onToggleAppearance();
        }
      }
      showToast(`Ran routine: ${routine.name}`);
      return `Ran **${routine.name}** (${routine.summary}).`;
    },
    [
      appearance,
      boardState.tuning.privacy,
      dispatch,
      dispatchUnknown,
      onToggleAppearance,
      toggleScenario,
    ],
  );

  const actionHandlers = useMemo<GlanceActionHandlers>(
    () => ({
      currentAppearance: appearance,
      onSwitchScenario: (target) => toggleScenario(target),
      onSetPreset: (target) => dispatchUnknown(`tune:preset-${target}`, { source: 'glance' }),
      onToggleAppearance,
      onRunRoutine: runRoutine,
    }),
    [appearance, dispatchUnknown, onToggleAppearance, runRoutine, toggleScenario],
  );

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
      if (feedback) showToast(feedback);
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
    cancelInFlight();
    onClose();
  }, [cancelInFlight, hasPendingDispatchOrEdit, onClose]);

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
            text: `Gathering bounded context for **${event.title}**…`,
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
      assistantTasks,
      appendMessages,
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

  // Keyboard shortcuts inside open Glance: Esc safely closes/collapses, Shift+G toggles Centered Modal.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape' && isExpanded) {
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
  }, [handleSafeDismiss, isExpanded, open, toggleLayoutMode]);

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

  const tryLocalCommand = useCallback(
    (raw: string): string | null => {
      const trimmed = raw.trim();
      const lower = trimmed.toLowerCase();

      if (lower === '/help') {
        return [
          '### Glance Commands',
          ...SLASH_COMMANDS.map((c) => `- \`${c.cmd.trim()}\` — ${c.desc}`),
        ].join('\n');
      }

      if (lower === '/weather') {
        if (weather.temp === null) {
          return `**${boardState.locale.name}:** ${weather.condition}`;
        }
        const nextSlots = weather.hourly6
          .slice(0, 4)
          .map((s) => `${s.label} ${s.temp}°`)
          .join(' · ');
        return `**${boardState.locale.name}:** ${formatWeatherTemp(weather)} (feels ${weather.feelsLike ?? weather.temp}${weather.unitSymbol}), ${weather.condition}.${nextSlots ? `\n- Next hours: ${nextSlots}` : ''}`;
      }

      if (lower === '/work' || lower === '/personal' || lower === '/school' || lower === '/all') {
        const target = lower.slice(1) as 'work' | 'personal' | 'school' | 'all';
        toggleScenario(target);
        return `Switched active workspace scenario to **${target.toUpperCase()}**.`;
      }

      if (lower === '/focus') {
        dispatch('tune:preset-focus', { source: 'glance' });
        return 'Applied **Focus** preset across your board.';
      }

      if (lower === '/privacy') {
        dispatch('privacy:curtain', { source: 'glance' });
        return `Toggled **Privacy Curtain** (${boardState.tuning.privacy ? 'Off' : 'On'}).`;
      }

      if (lower === '/new') {
        const fresh = createGlanceThread('New chat', []);
        commit((prev) => ({
          ...prev,
          activeThreadId: fresh.id,
          threads: [fresh, ...prev.threads].slice(0, 24),
        }));
        return null;
      }

      if (lower.startsWith('/task ')) {
        const text = trimmed.slice(6).trim();
        if (text) {
          const high = /\bhigh\b|\burgent\b/i.test(text);
          const priority: 'high' | 'normal' = high ? 'high' : 'normal';
          commit((prev) => ({
            ...prev,
            tasks: [
              {
                id: makeGlanceTaskId(),
                text,
                priority,
                done: false,
                createdAt: Date.now(),
              },
              ...prev.tasks,
            ],
          }));
          return `Added task: **${text}**${high ? ' (high priority)' : ''}.`;
        }
      }

      if (lower.startsWith('/wait ')) {
        const body = trimmed.slice(6).trim();
        const parts = body.split('|').map((s) => s.trim());
        const person = parts[0] ?? '';
        const item = parts.slice(1).join(' | ') || person;
        if (person) {
          commit((prev) => ({
            ...prev,
            waitingOn: [
              {
                id: makeGlanceId('wait'),
                person: parts.length > 1 ? person : 'Contact',
                item,
                status: 'open' as const,
                createdAt: Date.now(),
              },
              ...prev.waitingOn,
            ].slice(0, 60),
          }));
          return `Tracking Waiting-On: **${parts.length > 1 ? person : 'Contact'}** — ${item}.`;
        }
      }

      if (lower.startsWith('/timer ')) {
        const parsed = parseTimerTarget(trimmed.slice(7).trim());
        if (!parsed) return 'Try `/timer 10m tea` or `/timer 45s stretch`.';
        const now = Date.now();
        commit((prev) => ({
          ...prev,
          timers: [
            {
              id: makeGlanceId('tmr'),
              label: parsed.label,
              durationSec: parsed.durationSec,
              endsAt: now + parsed.durationSec * 1000,
              createdAt: now,
            },
            ...prev.timers,
          ].slice(0, 12),
        }));
        return `Started timer **${parsed.label}** (${Math.round(parsed.durationSec / 60) || `${parsed.durationSec}s`} ${parsed.durationSec >= 60 ? 'min' : ''}).`.replace(
          ' ).',
          ').',
        );
      }

      if (lower.startsWith('/schedule ')) {
        const title = trimmed.slice(10).trim();
        if (title) {
          commit((prev) => ({
            ...prev,
            agenda: [
              { id: makeGlanceId('ag'), title, when: 'Today', source: 'local' as const },
              ...prev.agenda,
            ].slice(0, 120),
          }));
          return `Scheduled on your local agenda: **${title}**.`;
        }
      }

      if (lower.startsWith('/remember ')) {
        const rawFact = trimmed.slice(10).trim();
        if (rawFact) {
          commit((prev) => ({
            ...prev,
            facts: [
              {
                id: makeGlanceId('fact'),
                category: 'General' as const,
                text: rawFact,
                createdAt: Date.now(),
              },
              ...prev.facts,
            ].slice(0, 60),
          }));
          return `Saved to memory: _${rawFact}_.`;
        }
      }

      if (lower.startsWith('/note ')) {
        const text = trimmed.slice(6).trim();
        if (text) {
          commit((prev) => ({
            ...prev,
            notes: [{ id: makeGlanceId('note'), text, createdAt: Date.now() }, ...prev.notes].slice(
              0,
              60,
            ),
          }));
          return `Saved quick note: **${text}**.`;
        }
      }

      return null;
    },
    [boardState.locale.name, boardState.tuning.privacy, commit, dispatch, toggleScenario, weather],
  );

  const sendPrompt = useCallback(
    async (rawText: string): Promise<void> => {
      const text = rawText.trim();
      if (!text || streaming) return;
      setInput('');
      setView('chat');

      if (text.toLowerCase() === '/new') {
        tryLocalCommand('/new');
        showToast('Started a new Glance thread');
        return;
      }

      const myGen = ++generationRef.current;
      const myAccount = accountKeyRef.current;
      const isStale = (): boolean =>
        generationRef.current !== myGen || accountKeyRef.current !== myAccount;

      const userMsg: GlanceMessage = {
        id: makeGlanceId('u'),
        role: 'user',
        text,
        timestamp: Date.now(),
      };

      if (text.toLowerCase() === '/markets') {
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
          [
            userMsg,
            {
              id: assistantId,
              role: 'assistant',
              text: 'Fetching live Coinbase & Federal Reserve quotes…',
              timestamp: Date.now(),
            },
          ],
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
        if (storeRef.current.prefs.autoSpeak && !boardState.tuning.privacy) speakReply(reply);
        return;
      }

      const hubCmd = matchHubSlashCommand(text);
      if (hubCmd) {
        const assistantId = makeGlanceId('a');
        appendMessages(
          [
            userMsg,
            {
              id: assistantId,
              role: 'assistant',
              text: `Checking ${hubCmd}…`,
              timestamp: Date.now(),
            },
          ],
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
        if (storeRef.current.prefs.autoSpeak && !boardState.tuning.privacy) speakReply(reply);
        return;
      }

      const isBriefCommand = text.toLowerCase() === '/brief' || text.toLowerCase() === 'brief me';
      const isPrepCommand =
        text.toLowerCase() === '/prep' || text.toLowerCase().startsWith('/prep ');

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
        const query = text.slice(5).trim().toLowerCase();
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
                  ? `No upcoming calendar event matched **"${text.slice(5).trim()}"**.`
                  : 'No upcoming meetings found across connected calendars. Connect Google/Outlook/ICS in **Hub** to run `/prep`.',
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

      if (!isBriefCommand) {
        const localReply = tryLocalCommand(text);
        if (localReply !== null) {
          appendMessages(
            [
              userMsg,
              {
                id: makeGlanceId('a'),
                role: 'assistant',
                text: localReply,
                timestamp: Date.now(),
                model: 'local-engine',
              },
            ],
            text,
          );
          if (storeRef.current.prefs.autoSpeak && !boardState.tuning.privacy) {
            speakReply(localReply);
          }
          return;
        }
      }

      const assistantId = makeGlanceId('a');
      appendMessages(
        [
          userMsg,
          {
            id: assistantId,
            role: 'assistant',
            text: relay.enabled ? 'Thinking…' : 'Preparing briefing…',
            timestamp: Date.now(),
          },
        ],
        text,
      );

      // Intent-gated Hub hydration (skipped entirely when Privacy Curtain is active or query is local).
      const shouldHydrate =
        !boardState.tuning.privacy && (isBriefCommand || promptNeedsHubContext(text));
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
        privacyCurtain: boardState.tuning.privacy,
      });

      if (relay.enabled) {
        const controller = new AbortController();
        abortRef.current = controller;
        const promptForModel = isBriefCommand
          ? 'Give me a concise executive Chief-of-Staff briefing for today based on my current context. Highlight urgent meetings, conflicts, unavailable sources, high-priority/overdue tasks, Waiting-On items, weather, and top watches.'
          : text;

        const pendingAttachments = boardState.tuning.privacy ? [] : attachments;
        if (pendingAttachments.length > 0) setAttachments([]);

        const streamed = await streamGlanceChat({
          message: promptForModel,
          history: activeThread?.messages ?? [],
          context: packet.context,
          persona: latestStore.prefs.persona,
          mode: latestStore.prefs.modelMode,
          webSearch: latestStore.prefs.webSearch,
          hasHubContext: packet.hasHubContext,
          privacyCurtain: boardState.tuning.privacy,
          ...(pendingAttachments.length > 0 ? { attachments: pendingAttachments } : {}),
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
          // Run returned model actions through the shared security policy gate.
          let proposals = [] as ReturnType<typeof applyModelActions>['proposals'];
          let undoEntries = [] as ReturnType<typeof applyModelActions>['undoEntries'];
          if (streamed.completed && streamed.actions.length > 0) {
            commit(
              (prev) => {
                const exec = applyModelActions(prev, streamed.actions, actionHandlers);
                proposals = exec.proposals;
                undoEntries = exec.undoEntries;
                return exec.nextStore;
              },
              { assistant: true },
            );
          }

          patchAssistantMessage(assistantId, {
            text: streamed.completed
              ? streamed.text
              : `${streamed.text}\n\n_(Stream interrupted before completion — no actions were executed.)_`,
            model: streamed.model ?? relay.model ?? 'relay',
            ...(streamed.citations.length > 0 ? { citations: streamed.citations } : {}),
            ...(streamed.searchQueries.length > 0 ? { searchQueries: streamed.searchQueries } : {}),
            ...(streamed.drafts.length > 0 ? { drafts: streamed.drafts } : {}),
            ...(proposals.length > 0 ? { proposals } : {}),
            ...(streamed.externalProposals.length > 0
              ? { externalProposals: streamed.externalProposals }
              : {}),
            ...(undoEntries.length > 0 ? { undoEntries } : {}),
            ...(streamed.followUps.length > 0 ? { followUps: streamed.followUps } : {}),
            ...(streamed.grounded ? { grounded: true } : {}),
            ...(packet.sourceBadges.length > 0 ? { sources: packet.sourceBadges } : {}),
          });

          if (latestStore.prefs.autoSpeak && !boardState.tuning.privacy) {
            speakReply(streamed.spoken ?? streamed.text);
          }
          return;
        }
      }

      setStreaming(false);
      // Deterministic offline synthesis fallback when Relay LLM isn't configured or unreachable
      const fallback = isBriefCommand
        ? buildOfflineChiefOfStaffBrief({
            localeName: boardState.locale.name,
            weatherSummary,
            watches: watchSummaries,
            tasks: ownTasks,
            waitingOn: latestStore.waitingOn,
            hubSnapshot: hydratedSnapshot,
            privacyCurtain: boardState.tuning.privacy,
          })
        : [
            `Here's what I see on your board for **${boardState.locale.name}** (${weatherSummary}):`,
            watchSummaries[0]
              ? `- Leading watch: **${watchSummaries[0].name}** — ${
                  boardState.tuning.privacy && watchSummaries[0].kind === 'Fintech'
                    ? '•••• (Privacy Curtain)'
                    : watchSummaries[0].headline
                }`
              : '- No active watches yet.',
            `- Try \`/brief\`, \`/weather\`, \`/work\`, \`/task ...\`, \`/timer 10m tea\`, or \`/help\` for instant actions.`,
          ].join('\n');
      patchAssistantMessage(assistantId, {
        text: fallback,
        model: 'local-fallback',
        ...(packet.sourceBadges.length > 0 ? { sources: packet.sourceBadges } : {}),
      });
      if (latestStore.prefs.autoSpeak && !boardState.tuning.privacy) speakReply(fallback);
    },
    [
      assistantTasks,
      actionHandlers,
      activeThread?.messages,
      appendMessages,
      attachments,
      boardState.locale.name,
      boardState.tuning.privacy,
      commit,
      focusedEntry?.watch.name,
      getAccessToken,
      handlePrepMeeting,
      hubSignals,
      hubSnapshot,
      patchAssistantMessage,
      refreshRailSnapshot,
      relay.enabled,
      relay.model,
      scenarioState.active,
      speakReply,
      streaming,
      tryLocalCommand,
      watchSummaries,
      weatherSummary,
    ],
  );

  useEffect(() => {
    if (open && initialCommand) {
      onConsumeInitialCommand?.();
      void sendPrompt(initialCommand);
    }
  }, [initialCommand, onConsumeInitialCommand, open, sendPrompt]);

  const messageCount = activeThread?.messages.length ?? 0;

  useEffect(() => {
    if (messageCount >= 0 && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [messageCount]);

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

  const toggleLiveVoice = useCallback(async (): Promise<void> => {
    if (liveRef.current) {
      liveRef.current.stop();
      liveRef.current = null;
      return;
    }
    if (boardState.tuning.privacy) {
      showToast('Gemini Live voice is disabled while Privacy Curtain is active.');
      return;
    }
    if (!relay.liveVoice) {
      showToast('Gemini Live voice requires Gemini to be configured on Relay.');
      return;
    }
    try {
      const voiceMod = await import('./glanceVoice');
      const latestStore = storeRef.current;
      const generation = generationRef.current;
      const ownTasks = await assistantTasks();
      // The Privacy Curtain or an account change may have come in between.
      if (generationRef.current !== generation) return;
      const livePacket = buildGlanceContextPacket({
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
        hubSnapshot,
        privacyCurtain: false,
        maxBytes: MAX_LIVE_CONTEXT_BYTES,
      });
      setLiveTurns([]);
      setLiveUserCaption('');
      setLiveModelCaption('');
      const handle = await voiceMod.startGeminiLiveSession({
        voice: latestStore.prefs.ttsVoice,
        persona: latestStore.prefs.persona,
        context: livePacket.context,
        privacyCurtain: boardState.tuning.privacy,
        accessToken: getAccessToken(),
        onState: setLiveState,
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
          // Read-only + timer Live Voice tools ONLY — spoken "yes" NEVER authorizes persistent or external writes.
          const args = call.args ?? {};
          const actionType = typeof args['type'] === 'string' ? args['type'].trim() : '';
          const target = typeof args['target'] === 'string' ? args['target'].trim() : undefined;
          const allowedLive = new Set([
            'switch_scenario',
            'set_preset',
            'set_appearance',
            'set_timer',
            'cancel_timer',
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
        onError: (msg) => showToast(msg),
        onClose: () => {
          liveRef.current = null;
          setLiveState('closed');
          setLiveMuted(false);
          setLiveLevel(0);
        },
      });
      liveRef.current = handle;
    } catch (err) {
      setLiveState('closed');
      showToast(err instanceof Error ? err.message : 'Could not start Gemini Live voice.');
    }
  }, [
    assistantTasks,
    actionHandlers,
    boardState.locale.name,
    boardState.tuning.privacy,
    commit,
    focusedEntry?.watch.name,
    getAccessToken,
    hubSignals,
    hubSnapshot,
    relay.liveVoice,
    scenarioState.active,
    watchSummaries,
    weatherSummary,
  ]);

  const toggleVoiceInput = async (): Promise<void> => {
    if (boardState.tuning.privacy) {
      showToast('Voice input is disabled while Privacy Curtain is active');
      return;
    }
    if (listening) {
      if (dictationRef.current) {
        const handle = dictationRef.current;
        dictationRef.current = null;
        setListening(false);
        const text = await handle.stopAndTranscribe();
        if (text) {
          setInput(text);
          void sendPrompt(text);
        }
        return;
      }
      recRef.current?.stop();
      setListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    const preferGemini =
      (store.prefs.sttMode === 'gemini' && relay.stt) ||
      (store.prefs.sttMode === 'auto' && !Ctor && relay.stt);

    if (preferGemini) {
      try {
        const voiceMod = await import('./glanceVoice');
        const handle = await voiceMod.startGeminiDictation({
          accessToken: getAccessToken(),
          lang: navigator.language || 'en-US',
        });
        dictationRef.current = handle;
        setListening(true);
        showToast('Listening via Gemini Audio STT — click mic again to send');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not access microphone.');
      }
      return;
    }

    if (!Ctor) {
      showToast('Speech recognition is unavailable here');
      return;
    }
    const rec = new Ctor();
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript ?? '';
      if (transcript.trim()) {
        setInput(transcript.trim());
        void sendPrompt(transcript.trim());
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const slashMatches = useMemo(() => {
    if (!input.startsWith('/')) return [];
    const q = input.toLowerCase();
    return SLASH_COMMANDS.filter((c) => c.cmd.toLowerCase().startsWith(q)).slice(0, 5);
  }, [input]);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return store.threads;
    return store.threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.messages.some((m) => m.text.toLowerCase().includes(q)),
    );
  }, [store.threads, threadSearch]);

  const filteredFacts = useMemo(() => {
    if (factFilter === 'All') return store.facts;
    return store.facts.filter((f) => f.category === factFilter);
  }, [factFilter, store.facts]);

  if (!open) return null;

  const handleSubmit = (ev: FormEvent): void => {
    ev.preventDefault();
    void sendPrompt(input);
  };

  const drawerClass = [
    'df-glance-drawer',
    isExpanded
      ? 'df-glance-drawer--expanded'
      : store.prefs.docked
        ? 'df-glance-drawer--docked'
        : '',
    store.prefs.largeText ? 'df-glance-drawer--large' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const openTaskCount = tasks.filter((t) => !t.done).length;
  const finished = tasks.filter((t) => t.done).slice(0, MAX_DONE_SHOWN);
  const listedTasks = [...tasks.filter((t) => !t.done), ...finished];
  const openWaitCount = store.waitingOn.filter((w) => w.status === 'open').length;

  const geminiDisabledTip = 'Connect Gemini API key in Admin → Integrations to enable';

  const overlay = (
    <div className={isExpanded ? 'df-glance-modal-backdrop' : 'df-glance-shell'}>
      {isExpanded ? (
        <button
          type="button"
          className="df-glance-modal-scrim-btn"
          aria-label="Close Glance modal"
          tabIndex={-1}
          onClick={handleSafeDismiss}
        />
      ) : null}
      <div
        className={drawerClass}
        role="dialog"
        aria-modal={isExpanded}
        aria-label="Glance personal assistant"
      >
        <header className="df-glance-head">
          <div className="df-glance-id">
            <img src="/alpha/media/glance-avatar-128.webp" alt="" width={34} height={34} />
            <div>
              <h2>Glance</h2>
              <small>
                {boardState.tuning.privacy
                  ? 'Privacy Curtain active · Hub withheld'
                  : relay.enabled
                    ? `${relay.provider}${relay.model ? ` · ${store.prefs.modelMode === 'deep' && relay.proModel ? relay.proModel : relay.model}` : ''}`
                    : 'Chief of Staff · Local mode (Connect Gemini in Admin)'}
              </small>
            </div>
          </div>
          <div className="df-glance-head-actions">
            <button
              type="button"
              className="df-glance-chip df-glance-mode-btn"
              aria-label={isExpanded ? 'Switch to compact drawer' : 'Switch to centered modal'}
              title={
                isExpanded
                  ? 'Switch to compact drawer (Shift+G)'
                  : 'Switch to centered Chief of Staff modal (Shift+G)'
              }
              onClick={toggleLayoutMode}
            >
              <Icon name={isExpanded ? 'minimize-2' : 'maximize-2'} size={14} />
              <span>{isExpanded ? 'Compact' : 'Modal'}</span>
            </button>
            <button
              type="button"
              className="df-ws-icon-btn"
              aria-label="Close Glance"
              onClick={handleSafeDismiss}
            >
              <Icon name="x" size={16} />
            </button>
          </div>
        </header>

        <fieldset className="df-glance-tabs" aria-label="Glance sections">
          {(['chat', 'tools', 'memory', 'threads'] as const).map((tab) => (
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
                      aria-pressed={store.prefs.modelMode === 'fast'}
                      disabled={!relay.enabled}
                      title={relay.enabled ? 'Fast Gemini Flash mode' : geminiDisabledTip}
                      onClick={() =>
                        commit((prev) => ({
                          ...prev,
                          prefs: { ...prev.prefs, modelMode: 'fast' },
                        }))
                      }
                    >
                      Fast
                    </button>
                    <button
                      type="button"
                      className="df-glance-chip"
                      aria-pressed={store.prefs.modelMode === 'deep'}
                      disabled={!relay.enabled || !relay.deepMode}
                      title={
                        relay.enabled && relay.deepMode
                          ? 'Deep reasoning Pro mode'
                          : geminiDisabledTip
                      }
                      onClick={() =>
                        commit((prev) => ({
                          ...prev,
                          prefs: { ...prev.prefs, modelMode: 'deep' },
                        }))
                      }
                    >
                      Deep
                    </button>
                  </div>
                  <div className="df-glance-toolbar__group">
                    <button
                      type="button"
                      className="df-glance-chip"
                      disabled={
                        boardState.tuning.privacy || !relay.enabled || !relay.searchGrounding
                      }
                      title={
                        boardState.tuning.privacy
                          ? 'Web Search is disabled while Privacy Curtain is active'
                          : !relay.enabled || !relay.searchGrounding
                            ? geminiDisabledTip
                            : 'Web Search mode (Auto disables search automatically when Hub data is attached)'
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
                      Search:{' '}
                      {boardState.tuning.privacy
                        ? 'Off (Curtain)'
                        : !relay.enabled
                          ? 'Off'
                          : store.prefs.webSearch}
                    </button>
                    <button
                      type="button"
                      className="df-glance-chip"
                      aria-pressed={liveState !== 'closed'}
                      disabled={boardState.tuning.privacy || !relay.enabled || !relay.liveVoice}
                      title={
                        boardState.tuning.privacy
                          ? 'Live Voice is disabled while Privacy Curtain is active'
                          : !relay.enabled || !relay.liveVoice
                            ? geminiDisabledTip
                            : 'Start read-only Gemini Live voice call'
                      }
                      onClick={() => void toggleLiveVoice()}
                    >
                      {liveState === 'closed' ? 'Live Call' : 'End Call'}
                    </button>
                    {!relay.enabled && relay.checked ? (
                      relay.localSetupAllowed ? (
                        <button
                          type="button"
                          className="df-glance-chip df-glance-chip--accent"
                          onClick={() => setView('memory')}
                        >
                          Connect Gemini
                        </button>
                      ) : (
                        <a
                          className="df-glance-chip df-glance-chip--link df-glance-chip--accent"
                          href="/admin"
                        >
                          Connect Gemini →
                        </a>
                      )
                    ) : null}
                  </div>
                </div>

                {liveState !== 'closed' ? (
                  <div className="df-glance-live-hud" role="status">
                    <div className="df-glance-row">
                      <strong>
                        Gemini Live ·{' '}
                        {liveState === 'connecting'
                          ? 'Connecting…'
                          : liveState === 'speaking'
                            ? 'Speaking'
                            : 'Listening'}
                      </strong>
                      <div className="df-glance-toolbar__group">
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
                          onClick={() => void toggleLiveVoice()}
                        >
                          Hang up
                        </button>
                      </div>
                    </div>
                    <div className="df-glance-live-meter" aria-hidden="true">
                      <div
                        className="df-glance-live-meter__fill"
                        style={{ width: `${Math.round(liveLevel * 100)}%` }}
                      />
                    </div>
                    {liveUserCaption || liveModelCaption ? (
                      <div className="df-bento-muted">
                        {liveUserCaption ? <div>You: {liveUserCaption}</div> : null}
                        {liveModelCaption ? <div>Glance: {liveModelCaption}</div> : null}
                      </div>
                    ) : (
                      <div className="df-bento-muted">
                        Read-only voice mode · Captions stay ephemeral unless you click Save
                        transcript.
                      </div>
                    )}
                  </div>
                ) : null}

                <div ref={bodyRef} className="df-glance-body" aria-live="polite">
                  {(activeThread?.messages.length ?? 0) === 0 ? (
                    <div className="df-glance-msg df-glance-msg--assistant">
                      <SafeMarkdown
                        content={`Hi — I'm **Glance**. Ask anything about your **${boardState.locale.name}** board, run \`/brief\`, triage \`/inbox\` or \`/next\`, track \`/wait\`, or add tasks with \`/task\`.`}
                      />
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
                      {msg.role === 'user' ? msg.text : <SafeMarkdown content={msg.text} />}
                      {msg.role === 'assistant' ? (
                        <>
                          <GlanceMessageExtras
                            messageId={msg.id}
                            {...(msg.citations ? { citations: msg.citations } : {})}
                            {...(msg.drafts ? { drafts: msg.drafts } : {})}
                            {...(msg.proposals ? { proposals: msg.proposals } : {})}
                            {...(msg.externalProposals
                              ? { externalProposals: msg.externalProposals }
                              : {})}
                            {...(msg.undoEntries ? { undoEntries: msg.undoEntries } : {})}
                            {...(msg.followUps ? { followUps: msg.followUps } : {})}
                            {...(msg.sources ? { sources: msg.sources } : {})}
                            calendarEvents={hubSnapshot?.events ?? []}
                            {...(hubSnapshot?.sources ? { hubSources: hubSnapshot.sources } : {})}
                            privacyCurtain={boardState.tuning.privacy}
                            onApproveProposal={handleApproveProposal}
                            onDismissProposal={handleDismissProposal}
                            onEditExternalProposal={handleEditExternalProposal}
                            onApproveExternalProposal={handleApproveExternalProposal}
                            onCancelExternalProposal={handleCancelExternalProposal}
                            onDirtyProposalChange={handleDirtyProposalChange}
                            onUndoEntry={handleUndoEntry}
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
                              {!boardState.tuning.privacy ? (
                                <button
                                  type="button"
                                  className="df-glance-chip"
                                  aria-label="Read message aloud"
                                  onClick={() => speakReply(msg.text)}
                                >
                                  Speak
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </>
                      ) : null}
                    </div>
                  ))}
                </div>

                <div className="df-glance-chips">
                  {(['/brief', '/prep', '/next', '/inbox', '/weather', '/help'] as const).map(
                    (chip) => (
                      <button
                        key={chip}
                        type="button"
                        className="df-glance-chip"
                        onClick={() => void sendPrompt(chip)}
                      >
                        {chip}
                      </button>
                    ),
                  )}
                </div>

                {slashMatches.length > 0 ? (
                  <div className="df-glance-slash-list">
                    {slashMatches.map((m) => (
                      <button
                        key={m.cmd}
                        type="button"
                        className="df-glance-slash-item"
                        onClick={() => setInput(m.cmd)}
                      >
                        <strong>{m.cmd.trim()}</strong>
                        <span>{m.desc}</span>
                      </button>
                    ))}
                  </div>
                ) : null}

                {attachments.length > 0 ? (
                  <div className="df-glance-attachments">
                    {attachments.map((att) => (
                      <span
                        key={`${att.name}-${att.data.slice(0, 16)}`}
                        className="df-glance-source-pill"
                      >
                        {att.name}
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

                <form
                  className="df-glance-composer"
                  onSubmit={handleSubmit}
                  onDragOver={(ev) => {
                    if (!boardState.tuning.privacy) ev.preventDefault();
                  }}
                  onDrop={(ev) => {
                    ev.preventDefault();
                    if (ev.dataTransfer.files?.length) {
                      void addFilesAsAttachments(ev.dataTransfer.files);
                    }
                  }}
                >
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
                    className="df-ws-icon-btn"
                    aria-label="Attach image, PDF, or text file"
                    title={
                      relay.vision
                        ? 'Attach file (or paste screenshot)'
                        : 'Attach file (connect Gemini in Admin → Integrations to enable vision & documents)'
                    }
                    disabled={boardState.tuning.privacy || !relay.vision || attachments.length >= 4}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Icon name="plus" size={15} />
                  </button>
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label="Attach image, PDF, or text file"
                    title={
                      relay.vision
                        ? 'Attach file (or paste screenshot)'
                        : 'Attach file (connect Gemini in Admin → Integrations to enable vision & documents)'
                    }
                    disabled={boardState.tuning.privacy || !relay.vision || attachments.length >= 4}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Icon name="plus" size={15} />
                  </button>
                  <button
                    type="button"
                    className={listening ? 'df-ws-icon-btn active' : 'df-ws-icon-btn'}
                    aria-label={listening ? 'Stop voice input' : 'Speak to Glance'}
                    aria-pressed={listening}
                    disabled={boardState.tuning.privacy}
                    onClick={() => void toggleVoiceInput()}
                  >
                    <Icon name="radio" size={15} />
                  </button>
                  <input
                    type="text"
                    className="df-glance-input"
                    aria-label="Message Glance"
                    placeholder={
                      boardState.tuning.privacy
                        ? 'Privacy Curtain active — Hub & history withheld…'
                        : 'Ask Glance or type / for commands…'
                    }
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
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
                    <button type="submit" className="df-ws-action-btn df-ws-action-btn--primary">
                      Send
                    </button>
                  )}
                </form>
              </>
            ) : view === 'tools' ? (
              <div className="df-glance-body">
                {store.timers.length > 0 ? (
                  <section className="df-glance-card">
                    <h3>Active Timers ({store.timers.length})</h3>
                    {store.timers.map((tm) => (
                      <div key={tm.id} className="df-glance-row">
                        <div>
                          <strong>{tm.label}</strong>
                          <div className="df-bento-muted">
                            {tm.endsAt <= nowTick
                              ? 'Done!'
                              : formatRemainingSec(tm.endsAt, nowTick)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="df-ws-icon-btn"
                          aria-label={`Cancel timer ${tm.label}`}
                          onClick={() =>
                            commit((prev) => ({
                              ...prev,
                              timers: prev.timers.filter((t) => t.id !== tm.id),
                            }))
                          }
                        >
                          <Icon name="x" size={13} />
                        </button>
                      </div>
                    ))}
                  </section>
                ) : null}

                <section className="df-glance-card">
                  <h3>Tasks ({openTaskCount} open)</h3>
                  <form
                    className="df-glance-row"
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      if (!newTaskText.trim()) return;
                      commit((prev) => ({
                        ...prev,
                        tasks: [
                          {
                            id: makeGlanceTaskId(),
                            text: newTaskText.trim(),
                            priority: 'normal',
                            done: false,
                            createdAt: Date.now(),
                          },
                          ...prev.tasks,
                        ],
                      }));
                      setNewTaskText('');
                    }}
                  >
                    <input
                      type="text"
                      className="df-glance-input"
                      aria-label="New task"
                      placeholder="Add a task…"
                      value={newTaskText}
                      onChange={(e) => setNewTaskText(e.target.value)}
                    />
                    <button type="submit" className="df-ws-action-btn">
                      Add
                    </button>
                  </form>
                  <p className="df-bento-muted">
                    {tasksStatus === 'unavailable'
                      ? 'Tasks cannot be read right now. Reload to try again.'
                      : boardState.tuning.privacy
                        ? 'Tasks are hidden while the Privacy Curtain is on.'
                        : 'The same list as Hub Tasks. The assistant and sync only use tasks added here.'}
                  </p>
                  {(boardState.tuning.privacy ? [] : listedTasks).map((task) => (
                    <div key={task.id} className="df-glance-row">
                      <button
                        type="button"
                        className={
                          task.done
                            ? 'df-glance-row--done df-glance-toast__btn'
                            : 'df-glance-toast__btn'
                        }
                        onClick={() =>
                          commit((prev) => ({
                            ...prev,
                            tasks: prev.tasks.map((t) =>
                              t.id === task.id ? { ...t, done: !t.done } : t,
                            ),
                          }))
                        }
                      >
                        {task.done ? '✓ ' : '○ '}
                        {task.text}
                        {task.priority === 'high' ? ' · High' : ''}
                        {task.dueAt ? ` · ${task.dueAt}` : ''}
                      </button>
                      <button
                        type="button"
                        className="df-ws-icon-btn"
                        aria-label={`Delete task ${task.text}`}
                        onClick={() =>
                          commit((prev) => ({
                            ...prev,
                            tasks: prev.tasks.filter((t) => t.id !== task.id),
                          }))
                        }
                      >
                        <Icon name="x" size={13} />
                      </button>
                    </div>
                  ))}
                </section>

                <section className="df-glance-card">
                  <h3>Waiting On ({openWaitCount} open)</h3>
                  <form
                    className="df-glance-row"
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      if (!newWaitPerson.trim() || !newWaitItem.trim()) return;
                      commit((prev) => ({
                        ...prev,
                        waitingOn: [
                          {
                            id: makeGlanceId('wait'),
                            person: newWaitPerson.trim().slice(0, 80),
                            item: newWaitItem.trim().slice(0, 200),
                            status: 'open' as const,
                            createdAt: Date.now(),
                          },
                          ...prev.waitingOn,
                        ].slice(0, 60),
                      }));
                      setNewWaitPerson('');
                      setNewWaitItem('');
                    }}
                  >
                    <input
                      type="text"
                      className="df-glance-input"
                      aria-label="Waiting on person"
                      placeholder="Who…"
                      value={newWaitPerson}
                      onChange={(e) => setNewWaitPerson(e.target.value)}
                    />
                    <input
                      type="text"
                      className="df-glance-input"
                      aria-label="Waiting on item"
                      placeholder="What…"
                      value={newWaitItem}
                      onChange={(e) => setNewWaitItem(e.target.value)}
                    />
                    <button type="submit" className="df-ws-action-btn">
                      Track
                    </button>
                  </form>
                  {store.waitingOn.map((w) => (
                    <div key={w.id} className="df-glance-row">
                      <button
                        type="button"
                        className={
                          w.status === 'resolved'
                            ? 'df-glance-row--done df-glance-toast__btn'
                            : 'df-glance-toast__btn'
                        }
                        onClick={() =>
                          commit((prev) => ({
                            ...prev,
                            waitingOn: prev.waitingOn.map((item) =>
                              item.id === w.id
                                ? {
                                    ...item,
                                    status:
                                      item.status === 'open'
                                        ? ('resolved' as const)
                                        : ('open' as const),
                                  }
                                : item,
                            ),
                          }))
                        }
                      >
                        {w.status === 'resolved' ? '✓ ' : '⏳ '}
                        <strong>{w.person}:</strong> {w.item}
                      </button>
                      <button
                        type="button"
                        className="df-ws-icon-btn"
                        aria-label={`Delete waiting on ${w.person}`}
                        onClick={() =>
                          commit((prev) => ({
                            ...prev,
                            waitingOn: prev.waitingOn.filter((item) => item.id !== w.id),
                          }))
                        }
                      >
                        <Icon name="x" size={13} />
                      </button>
                    </div>
                  ))}
                </section>

                <section className="df-glance-card">
                  <h3>Routines</h3>
                  {store.routines.map((routine) => (
                    <div key={routine.id} className="df-glance-row">
                      <div>
                        <strong>{routine.name}</strong>
                        <div className="df-bento-muted">{routine.summary}</div>
                      </div>
                      <button
                        type="button"
                        className="df-ws-action-btn"
                        onClick={() => {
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
                      >
                        Run
                      </button>
                    </div>
                  ))}
                </section>

                <section className="df-glance-card">
                  <h3>Agenda ({store.agenda.length})</h3>
                  {store.agenda.length === 0 ? (
                    <p className="df-bento-muted">
                      No scheduled items yet. Try `/schedule Standup 10am`.
                    </p>
                  ) : (
                    store.agenda.map((item) => (
                      <div key={item.id} className="df-glance-row">
                        <span>{item.title}</span>
                        <small className="df-bento-muted">{item.when}</small>
                      </div>
                    ))
                  )}
                </section>
              </div>
            ) : view === 'memory' ? (
              <div className="df-glance-body">
                <section className="df-glance-card">
                  <h3>Persona & Voice</h3>
                  <div className="df-glance-row">
                    <span>Style</span>
                    <div className="df-sc-chips">
                      {(['crisp', 'warm', 'detailed'] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          className="df-cat-chip"
                          aria-pressed={store.prefs.persona === p}
                          onClick={() =>
                            commit((prev) => ({ ...prev, prefs: { ...prev.prefs, persona: p } }))
                          }
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="df-glance-row">
                    <span>Speak replies automatically</span>
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={store.prefs.autoSpeak}
                      onClick={() =>
                        commit((prev) => ({
                          ...prev,
                          prefs: { ...prev.prefs, autoSpeak: !prev.prefs.autoSpeak },
                        }))
                      }
                    >
                      {store.prefs.autoSpeak ? 'On' : 'Off'}
                    </button>
                  </div>
                  <div className="df-glance-row">
                    <span>Gemini HD Voice</span>
                    <div className="df-glance-toolbar__group">
                      <select
                        aria-label="Gemini HD voice"
                        className="df-glance-select"
                        value={store.prefs.ttsVoice}
                        onChange={(e) =>
                          commit(
                            (prev) => ({
                              ...prev,
                              prefs: { ...prev.prefs, ttsVoice: e.target.value as GlanceVoiceId },
                            }),
                            { sync: true },
                          )
                        }
                      >
                        {GEMINI_VOICE_OPTIONS.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="df-glance-chip"
                        disabled={boardState.tuning.privacy}
                        onClick={() =>
                          speakReply(
                            `Hello, I am Glance speaking with the ${store.prefs.ttsVoice} voice.`,
                          )
                        }
                      >
                        Preview
                      </button>
                    </div>
                  </div>
                  <div className="df-glance-row">
                    <span>Voice input (STT)</span>
                    <div className="df-sc-chips">
                      {(['auto', 'gemini', 'browser'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          className="df-cat-chip"
                          aria-pressed={store.prefs.sttMode === mode}
                          onClick={() =>
                            commit(
                              (prev) => ({
                                ...prev,
                                prefs: { ...prev.prefs, sttMode: mode as GlanceSttMode },
                              }),
                              { sync: true },
                            )
                          }
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="df-glance-row">
                    <span>Large text</span>
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={store.prefs.largeText}
                      onClick={() =>
                        commit(
                          (prev) => ({
                            ...prev,
                            prefs: { ...prev.prefs, largeText: !prev.prefs.largeText },
                          }),
                          { sync: true },
                        )
                      }
                    >
                      {store.prefs.largeText ? 'On' : 'Off'}
                    </button>
                  </div>
                </section>

                <section className="df-glance-card">
                  <div className="df-glance-row">
                    <h3>Encrypted Memory Sync</h3>
                    <span className="df-glance-badge">{syncStatus}</span>
                  </div>
                  <p className="df-bento-muted">
                    Syncs structured Facts, tasks added in Glance, Waiting-On, Notes & Voice prefs
                    (AES-256-GCM with tombstone conflict resolution). Threads & pending approvals
                    stay local.
                  </p>
                  <div className="df-glance-row">
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={store.prefs.syncEnabled}
                      onClick={() =>
                        commit((prev) => ({
                          ...prev,
                          prefs: { ...prev.prefs, syncEnabled: !prev.prefs.syncEnabled },
                        }))
                      }
                    >
                      {store.prefs.syncEnabled ? 'Sync On' : 'Sync Paused'}
                    </button>
                    <button
                      type="button"
                      className="df-ws-action-btn"
                      disabled={!getAccessToken() || !store.prefs.syncEnabled}
                      onClick={() => void runCloudSync('push')}
                    >
                      Sync Now
                    </button>
                  </div>
                </section>

                {relay.localSetupAllowed ? (
                  <section className="df-glance-card">
                    <h3>Localhost Gemini Dev Setup</h3>
                    <p className="df-bento-muted">
                      Available only on direct non-production localhost connections.
                    </p>
                    <form
                      className="df-glance-row"
                      onSubmit={async (ev) => {
                        ev.preventDefault();
                        if (localGeminiKey.trim().length < 16) {
                          showToast('Enter a valid Gemini API key.');
                          return;
                        }
                        setLocalSetupBusy(true);
                        const res = await configureLocalGemini({
                          geminiApiKey: localGeminiKey.trim(),
                          voice: store.prefs.ttsVoice,
                          verify: true,
                        });
                        setLocalSetupBusy(false);
                        if (!res.ok) {
                          showToast(res.error);
                          return;
                        }
                        setLocalGeminiKey('');
                        showToast('Local Gemini connected!');
                        void probeGlanceRelay().then(setRelay);
                      }}
                    >
                      <input
                        type="password"
                        className="df-glance-input"
                        autoComplete="off"
                        aria-label="Local Gemini API key"
                        placeholder="AIza…"
                        value={localGeminiKey}
                        onChange={(e) => setLocalGeminiKey(e.target.value)}
                      />
                      <button type="submit" className="df-ws-action-btn" disabled={localSetupBusy}>
                        {localSetupBusy ? 'Verifying…' : 'Connect'}
                      </button>
                    </form>
                  </section>
                ) : !relay.enabled && relay.checked ? (
                  <section className="df-glance-card">
                    <div className="df-glance-row">
                      <h3>Gemini AI Provider</h3>
                      <a
                        className="df-glance-chip df-glance-chip--link df-glance-chip--accent"
                        href="/admin"
                      >
                        Open Admin →
                      </a>
                    </div>
                    <p className="df-bento-muted">
                      Connect your Gemini API key in Admin → Integrations (encrypted vault) to
                      unlock Fast/Deep models, Web Search grounding, HD Voice, Multimodal
                      attachments, and Live Voice calls.
                    </p>
                  </section>
                ) : null}

                <section className="df-glance-card">
                  <h3>Google Calendar & Gmail</h3>
                  <p className="df-bento-muted">
                    {google.connected
                      ? `Connected as ${google.email ?? 'Google account'} (Calendar: ${google.calendar ? 'On' : 'Off'}, Gmail: ${google.gmail ? 'On' : 'Off'})`
                      : google.configured
                        ? 'Google Workspace integration is ready — sign in on Relay to connect.'
                        : 'Google Calendar/Gmail OAuth is not configured on this Relay instance.'}
                  </p>
                </section>

                <section className="df-glance-card">
                  <h3>Saved Memory Facts ({store.facts.length})</h3>
                  <div className="df-sc-chips">
                    {(['All', 'VIP', 'Standing Rule', 'Project', 'General'] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className="df-cat-chip"
                        aria-pressed={factFilter === cat}
                        onClick={() => setFactFilter(cat)}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                  <form
                    className="df-glance-row"
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      if (!newFactText.trim()) return;
                      commit(
                        (prev) => ({
                          ...prev,
                          facts: [
                            {
                              id: makeGlanceId('fact'),
                              category: newFactCategory,
                              text: newFactText.trim(),
                              createdAt: Date.now(),
                              updatedAt: Date.now(),
                            },
                            ...prev.facts,
                          ],
                        }),
                        { sync: true },
                      );
                      setNewFactText('');
                    }}
                  >
                    <select
                      aria-label="Memory category"
                      className="df-glance-select"
                      value={newFactCategory}
                      onChange={(e) => setNewFactCategory(e.target.value as GlanceFactCategory)}
                    >
                      {GLANCE_FACT_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      className="df-glance-input"
                      aria-label="New memory fact"
                      placeholder="Remember a preference, VIP, or rule…"
                      value={newFactText}
                      onChange={(e) => setNewFactText(e.target.value)}
                    />
                    <button type="submit" className="df-ws-action-btn">
                      Save
                    </button>
                  </form>
                  {filteredFacts.map((fact) => (
                    <div key={fact.id} className="df-glance-row">
                      <span>
                        <span className="df-glance-badge">{fact.category}</span> {fact.text}
                      </span>
                      <button
                        type="button"
                        className="df-ws-icon-btn"
                        aria-label={`Remove memory fact ${fact.text}`}
                        onClick={() =>
                          commit(
                            (prev) => ({
                              ...prev,
                              facts: prev.facts.filter((f) => f.id !== fact.id),
                              tombstones: { ...prev.tombstones, [fact.id]: Date.now() },
                            }),
                            { sync: true },
                          )
                        }
                      >
                        <Icon name="x" size={13} />
                      </button>
                    </div>
                  ))}
                </section>
              </div>
            ) : (
              <div className="df-glance-body">
                <div className="df-glance-row">
                  <input
                    type="search"
                    className="df-glance-input"
                    aria-label="Search conversation threads"
                    placeholder="Filter threads…"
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
                {filteredThreads.map((th) => (
                  <div key={th.id} className="df-glance-card">
                    <div className="df-glance-row">
                      <button
                        type="button"
                        className="df-glance-toast__btn"
                        onClick={() => {
                          commit((prev) => ({ ...prev, activeThreadId: th.id }));
                          setView('chat');
                        }}
                      >
                        <strong>{th.title}</strong>
                        <div className="df-bento-muted">{th.messages.length} messages</div>
                      </button>
                      <button
                        type="button"
                        className="df-ws-action-btn"
                        onClick={() => {
                          const md = exportThreadMarkdown(th);
                          void navigator.clipboard
                            ?.writeText(md)
                            .then(() => showToast('Copied thread Markdown'));
                        }}
                      >
                        Export
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {isExpanded ? (
            <GlanceRail
              snapshot={hubSnapshot}
              loading={railLoading}
              privacyCurtain={boardState.tuning.privacy}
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
                commit((prev) => ({
                  ...prev,
                  waitingOn: prev.waitingOn.map((w) =>
                    w.id === waitId
                      ? {
                          ...w,
                          status: w.status === 'open' ? ('resolved' as const) : ('open' as const),
                        }
                      : w,
                  ),
                }))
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
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay;
}
