import type { TuningActor, TuningProfile } from '@dayflow/core';
import type { BoardActionEntry } from '@dayflow/store';
import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  emptyWeatherSnapshot,
  fetchLiveNews,
  fetchLiveWeather,
  type LiveFeedGroup,
  type LiveWeatherSnapshot,
  normalizeLocale,
  type WeatherUnits,
  type WorkspaceLocale,
} from '../api/newsApi';
import type { PromotedHubSignal } from '../hub/hubSalience';
import { useOptionalScenarios } from '../scenarios/scenariosStore';
import { showToast, showUndoToast } from '../ui/Toast';
import { createBoardActions } from './boardActions';
import { buildBoardCandidates, partitionRanked, type ShelfReason } from './boardCandidates';
import {
  alphaStubBoardEngine,
  type BoardEnginePort,
  type EngineStatus,
  isLivePort,
  type LiveBoardEnginePort,
  portTuningDb,
  type RankedBoardSnapshot,
} from './boardEnginePort';
import {
  assembleEntries,
  buildHubEntries,
  buildStoriesByWatch,
  getStorageAccountId,
  loadPersistedBoard,
  nullAccountId,
  type PersistedBoardState,
  type RankedWatchEntry,
  subscribeStorageAccount,
  type WatchChannel,
  type WorkspaceStory,
  type WorkspaceWatch,
} from './boardModel';
import {
  type CoreTuningStore,
  createCoreTuningStore,
  scopedTuningStorage,
} from './coreTuningStore';
import { STORAGE_KEYS, workspaceStorage } from './storage';
import { coreToLegacyView, legacyToCore, legacyViewChanged } from './tuningBridge';
import {
  encodeTuningCode,
  normalizeTuning,
  TUNING_PRESETS,
  type TuningConfig,
  type TuningPresetId,
} from './tuningCodec';

export type {
  PersistedBoardState,
  RankedWatchEntry,
  WatchChannel,
  WorkspaceStory,
  WorkspaceWatch,
} from './boardModel';

export interface BoardContextValue {
  readonly state: PersistedBoardState;
  readonly ranked: RankedBoardSnapshot;
  /** On the active board, in engine order (BOARD-02). */
  readonly entries: readonly RankedWatchEntry[];
  /** Shelved by the user or never ranked, each with its `shelfReason` (BOARD-06). */
  readonly shelvedEntries: readonly RankedWatchEntry[];
  readonly focusedEntry: RankedWatchEntry | null;
  readonly allStories: readonly WorkspaceStory[];
  readonly bookmarks: readonly WorkspaceStory[];
  readonly weather: LiveWeatherSnapshot;
  readonly feedStatus: 'live' | 'syncing' | 'offline';
  readonly activeCount: number;
  readonly inBriefCount: number;
  readonly filteredTotal: number;
  readonly mutedCount: number;
  readonly essentialHiddenCount: number;
  /** Watches outside the active scenario board (research Pattern 4). */
  readonly outsideCount: number;
  readonly boardKey: string;
  readonly engineStatus: EngineStatus;
  /** Why the engine fell back to simple ordering, when it did. */
  readonly engineFailure: string | null;
  /** Days since first launch from the live engine; null on the stub. */
  readonly coldStartDay: number | null;
  /** The engine's port revision; changes whenever a new snapshot or status lands. */
  readonly engineVersion: number;
  /** 05-23: the live engine port (reflow narration, layout undo), or null on the stub. */
  readonly livePort: LiveBoardEnginePort | null;
  /** Attach the board root for the engine's focus lock (pointer/focus inside holds reflow). */
  readonly attachBoardRoot: (root: HTMLElement | null) => void;
  readonly hubSignals: readonly PromotedHubSignal[];
  readonly setHubSignals: (signals: readonly PromotedHubSignal[]) => void;
  /**
   * Apart from `hubSignals`, which Glance sends with its questions: what the board knows about
   * messages stays on the device.
   */
  readonly setMessengerSignals: (signals: readonly PromotedHubSignal[]) => void;
  readonly focusWatch: (id: string) => void;
  readonly stepFocus: (delta: -1 | 1) => void;
  readonly refreshFeeds: () => Promise<void>;
  readonly toggleBookmark: (story: WorkspaceStory) => void;
  readonly isBookmarked: (storyId: string) => boolean;
  readonly togglePinWatch: (watchId: string) => void;
  readonly muteTopic24h: (watchId: string) => void;
  readonly unmuteTopic: (watchId: string) => void;
  readonly togglePauseWatch: (watchId: string) => void;
  /** BOARD-05 overrides (05-14): each writes the board ledger and offers a 30 s reasoned undo. */
  readonly snoozeWatch: (watchId: string) => void;
  readonly unsnoozeWatch: (watchId: string) => void;
  readonly shelveWatch: (watchId: string) => void;
  readonly unshelveWatch: (watchId: string) => void;
  readonly setWatchPrivate: (watchId: string, value: boolean) => void;
  /** 05-26 History card: undo one stored board-ledger row (writes a `revert` row). */
  readonly revertBoardAction: (entry: BoardActionEntry) => boolean;
  readonly setWatchMode: (watchId: string, mode: WatchChannel) => void;
  readonly addWatch: (name: string, kind: string, mode?: WatchChannel) => void;
  readonly upsertWatch: (watch: WorkspaceWatch) => void;
  readonly removeWatch: (watchId: string) => void;
  readonly toggleQuietHours: () => void;
  readonly setAlertLimit: (limit: number) => void;
  readonly setLocaleById: (cityId: 'nyc' | 'chicago' | 'sf') => void;
  readonly setLocale: (locale: WorkspaceLocale, units?: WeatherUnits) => void;
  readonly applySyncedLocale: (
    locale: WorkspaceLocale,
    units: WeatherUnits,
    updatedAt: number,
  ) => void;
  readonly setUnits: (units: WeatherUnits) => void;
  readonly updateTuning: (patch: Partial<TuningConfig>, reason: string) => void;
  readonly applyPreset: (presetId: Exclude<TuningPresetId, 'custom'>) => void;
  readonly importTuningCode: (code: string) => boolean;
  readonly togglePrivacy: () => void;
  /** The core profile the engine consumes (D-23); `state.tuning` is its 5.1 view. */
  readonly coreTuning: TuningProfile;
  /** Core-only knobs (lens, faucets), rollback, ledger and the shareable code. */
  readonly coreTuningStore: CoreTuningStore;
}

const BoardContext = createContext<BoardContextValue | null>(null);

export interface BoardProviderProps {
  readonly engine?: BoardEnginePort;
  /**
   * Status to report while `engine` is not a live port: `starting` while the live engine module
   * loads, `failed` if it could not load, `stub` when the stub was chosen (`?engine=stub`, tests).
   */
  readonly pendingStatus?: EngineStatus;
  readonly children: ReactNode;
}

const noSubscribe = (): (() => void) => () => {};
const zeroVersion = (): number => 0;
/** A time-sortable ledger id; keeps `@dayflow/core`'s ULID factory out of the main chunk. */
const ledgerId = (): string =>
  `${Date.now().toString(36).padStart(10, '0')}-${
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2)
  }`;

const countReason = (entries: readonly RankedWatchEntry[], reason: ShelfReason): number =>
  entries.filter((e) => e.shelfReason === reason).length;

const makeCoreTuningStore = (board: PersistedBoardState): CoreTuningStore =>
  createCoreTuningStore({
    storage: scopedTuningStorage(workspaceStorage),
    legacy: board.tuning,
    hasLegacy:
      workspaceStorage.getItem(STORAGE_KEYS.tuning) !== null ||
      workspaceStorage.getItem(STORAGE_KEYS.board) !== null,
    now: () => Date.now(),
    ulid: ledgerId,
    onPersistError: (err) => {
      // Signing in starts a new engine. The mirror is saved by then, and the new engine gets it too.
      if (err instanceof Error && err.message === 'engine stopped') return;
      showToast('Tuning kept for this session; it could not be saved');
    },
  });

export function BoardProvider({
  engine = alphaStubBoardEngine,
  pendingStatus = 'stub',
  children,
}: BoardProviderProps): JSX.Element {
  const storageAccountId = useSyncExternalStore(
    subscribeStorageAccount,
    getStorageAccountId,
    nullAccountId,
  );
  const [trackedAccountId, setTrackedAccountId] = useState<string | null>(storageAccountId);
  const [state, setState] = useState<PersistedBoardState>(loadPersistedBoard);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [liveFeeds, setLiveFeeds] = useState<readonly LiveFeedGroup[]>([]);
  const [weather, setWeather] = useState<LiveWeatherSnapshot>(() =>
    emptyWeatherSnapshot(state.locale, state.units, 'loading'),
  );
  const [feedStatus, setFeedStatus] = useState<'live' | 'syncing' | 'offline'>('syncing');
  const [hubSignals, setHubSignals] = useState<readonly PromotedHubSignal[]>([]);
  const fetchIdRef = useRef(0);
  const scenarios = useOptionalScenarios();
  const scenarioIds = scenarios?.watchIds ?? null;
  const scenarioBoardKey = scenarios?.boardKey ?? 'all';
  const live = isLivePort(engine) ? engine : null;
  const engineVersion = useSyncExternalStore(
    live ? live.subscribe : noSubscribe,
    live ? live.getVersion : zeroVersion,
    zeroVersion,
  );

  // The latest committed state for the action module, updated eagerly by its commits so two
  // actions in one event see each other.
  const stateRef = useRef(state);
  stateRef.current = state;
  const [messengerSignals, setMessengerSignals] = useState<readonly PromotedHubSignal[]>([]);
  const promoted = useMemo(
    () => [...hubSignals, ...messengerSignals],
    [hubSignals, messengerSignals],
  );
  const hubSignalsRef = useRef(hubSignals);
  hubSignalsRef.current = promoted;

  const [coreTuningStore, setCoreTuningStore] = useState(() => makeCoreTuningStore(state));

  // Re-hydrate account-scoped board, location, and tuning synchronously when the active storage
  // account switches (e.g., silent session restore on reload or sign-out), before any effect writes.
  if (storageAccountId !== trackedAccountId) {
    const reloaded = loadPersistedBoard();
    stateRef.current = reloaded;
    setTrackedAccountId(storageAccountId);
    setState(reloaded);
    setWeather(emptyWeatherSnapshot(reloaded.locale, reloaded.units, 'loading'));
    setCoreTuningStore(makeCoreTuningStore(reloaded));
  }
  const coreTuning = useSyncExternalStore(
    coreTuningStore.subscribe,
    coreTuningStore.getProfile,
    coreTuningStore.getProfile,
  );

  // The engine ranks on the core profile; every change reaches it (TUNE-03).
  useEffect(() => {
    if (isLivePort(engine)) engine.setProfile(coreTuning);
  }, [engine, coreTuning]);

  // 05-23: the core profile and ledger reach the store's tuning tables through the engine port.
  useEffect(() => {
    if (isLivePort(engine)) void coreTuningStore.attachDb(portTuningDb(engine));
  }, [engine, coreTuningStore]);

  const persistState = useCallback((next: PersistedBoardState): void => {
    workspaceStorage.setJson(STORAGE_KEYS.board, next);
    workspaceStorage.setJson(STORAGE_KEYS.tuning, next.tuning);
  }, []);

  const commitState = useCallback(
    (updater: (prev: PersistedBoardState) => PersistedBoardState): void => {
      setState((prev) => {
        const next = updater(prev);
        persistState(next);
        return next;
      });
    },
    [persistState],
  );

  const customTopicsKey = useMemo(
    () =>
      state.w
        .filter((w) => !w.desk && w.id !== 'weather' && !w.paused)
        .slice(0, 6)
        .map((w) => `${w.id}:${w.name}`)
        .join('|'),
    [state.w],
  );

  const refreshFeeds = useCallback(async (): Promise<void> => {
    const id = ++fetchIdRef.current;
    setFeedStatus('syncing');
    setWeather((prev) =>
      prev.isLive ? prev : emptyWeatherSnapshot(state.locale, state.units, 'loading'),
    );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const customTopics = customTopicsKey
      ? customTopicsKey.split('|').map((pair) => {
          const sep = pair.indexOf(':');
          return { id: pair.slice(0, sep), name: pair.slice(sep + 1) };
        })
      : [];

    try {
      const [newsResult, weatherResult] = await Promise.allSettled([
        fetchLiveNews(state.locale, controller.signal, customTopics),
        fetchLiveWeather(state.locale, state.units, controller.signal),
      ]);
      if (id !== fetchIdRef.current) return;

      let gotLive = false;
      if (newsResult.status === 'fulfilled' && newsResult.value.length > 0) {
        setLiveFeeds(newsResult.value);
        gotLive = true;
      }
      if (weatherResult.status === 'fulfilled') {
        setWeather(weatherResult.value);
        gotLive = true;
      } else {
        setWeather(emptyWeatherSnapshot(state.locale, state.units, 'unavailable'));
      }
      setFeedStatus(gotLive ? 'live' : 'offline');
    } finally {
      clearTimeout(timer);
    }
  }, [customTopicsKey, state.locale, state.units]);

  useEffect(() => {
    void refreshFeeds();
  }, [refreshFeeds]);

  // The desk payload this provider already fetched is the engine's only news input: no second
  // fetch. Re-pushing to a newly mounted engine is safe because the store ingest is idempotent.
  useEffect(() => {
    if (live && liveFeeds.length > 0) live.pushFeeds(liveFeeds);
  }, [live, liveFeeds]);

  // The user's city drives the device-direct sources (Open-Meteo, solar/lunar, holidays).
  useEffect(() => {
    if (!live) return;
    const { latitude, longitude, countryCode, name } = state.locale;
    live.syncLocale({
      latitude,
      longitude,
      name,
      ...(countryCode ? { country: countryCode } : {}),
    });
  }, [live, state.locale]);

  const storiesByWatch = useMemo(
    () =>
      buildStoriesByWatch({
        watches: state.w,
        liveFeeds,
        weather,
        localeName: state.locale.name,
        now: Date.now(),
      }),
    [liveFeeds, state.locale.name, state.w, weather],
  );

  const candidateSet = useMemo(
    () =>
      buildBoardCandidates({
        watches: state.w,
        storiesByWatch,
        mutedUntil: state.tuning.mutedTopics,
        essentialOnly: state.tuning.essentialOnly,
        scenarioWatchIds: scenarioIds,
        boardKey: scenarioBoardKey,
        now: Date.now(),
        hubSignals: promoted,
        masked: state.tuning.privacy,
      }),
    [
      promoted,
      scenarioBoardKey,
      scenarioIds,
      state.tuning.essentialOnly,
      state.tuning.mutedTopics,
      state.tuning.privacy,
      state.w,
      storiesByWatch,
    ],
  );

  useEffect(() => {
    live?.submit(candidateSet.engine, candidateSet.boardKey);
  }, [live, candidateSet]);

  const { ranked, entries, shelvedEntries, rankedVersion } = useMemo(() => {
    // `engineVersion` is read so every new snapshot re-projects; `rank()` itself is synchronous.
    const snapshot = engine.rank(candidateSet.rank, { now: Date.now() });
    const partition = partitionRanked(candidateSet, snapshot);
    const hub = buildHubEntries(promoted, state.tuning.privacy);
    const assembled = assembleEntries(partition, state.w, storiesByWatch, hub);
    return { ranked: snapshot, ...assembled, rankedVersion: engineVersion };
  }, [
    candidateSet,
    engine,
    engineVersion,
    promoted,
    state.tuning.privacy,
    state.w,
    storiesByWatch,
  ]);

  const engineStatus: EngineStatus = live ? live.status() : pendingStatus;
  const engineFailure = live ? live.failureReason() : null;
  const coldStartDay =
    live && ranked.source === 'salience-engine' ? (ranked.coldStartDay ?? null) : null;

  const attachBoardRoot = useCallback(
    (root: HTMLElement | null): void => {
      live?.attachRoot(root);
    },
    [live],
  );

  const focusedEntry = useMemo(() => {
    if (entries.length === 0) return null;
    if (focusedId) {
      const found = entries.find((e) => e.watch.id === focusedId);
      if (found) return found;
    }
    return entries[0] ?? null;
  }, [entries, focusedId]);

  const allStories = useMemo(
    () =>
      entries.flatMap((entry) =>
        // 'all' still has a 20-row rendering guard.
        entry.stories.slice(0, state.tuning.dropCap === 'all' ? 20 : state.tuning.dropCap),
      ),
    [entries, state.tuning.dropCap],
  );

  const bookmarks = useMemo(() => {
    const liveMap = new Map<string, WorkspaceStory>();
    for (const entry of entries) {
      for (const s of entry.stories) liveMap.set(s.id, s);
    }
    return state.saved.flatMap((id) => {
      const story = liveMap.get(id) ?? state.savedStories[id];
      return story ? [story] : [];
    });
  }, [entries, state.saved, state.savedStories]);

  const filteredTotal = useMemo(
    () => entries.reduce((sum, e) => sum + e.filteredCount, 0),
    [entries],
  );

  const focusWatch = useCallback((id: string): void => {
    setFocusedId(id);
  }, []);

  const stepFocus = useCallback(
    (delta: -1 | 1): void => {
      if (entries.length === 0) return;
      const curIdx = focusedEntry
        ? entries.findIndex((e) => e.watch.id === focusedEntry.watch.id)
        : 0;
      const nextIdx = (curIdx + delta + entries.length) % entries.length;
      const next = entries[nextIdx];
      if (next) setFocusedId(next.watch.id);
    },
    [entries, focusedEntry],
  );

  const isBookmarked = useCallback(
    (storyId: string): boolean => state.saved.includes(storyId),
    [state.saved],
  );

  const toggleBookmark = useCallback(
    (story: WorkspaceStory): void => {
      const wasSaved = state.saved.includes(story.id);
      commitState((prev) => {
        if (prev.saved.includes(story.id)) {
          const nextStories = { ...prev.savedStories };
          delete nextStories[story.id];
          return {
            ...prev,
            saved: prev.saved.filter((id) => id !== story.id),
            savedStories: nextStories,
          };
        }
        return {
          ...prev,
          saved: [story.id, ...prev.saved],
          savedStories: { ...prev.savedStories, [story.id]: story },
        };
      });
      showToast(wasSaved ? 'Removed bookmark' : 'Saved to bookmarks', {
        action: {
          label: 'Undo',
          onClick: () => {
            commitState((prev) => {
              if (wasSaved) {
                return {
                  ...prev,
                  saved: [story.id, ...prev.saved.filter((id) => id !== story.id)],
                  savedStories: { ...prev.savedStories, [story.id]: story },
                };
              }
              const nextStories = { ...prev.savedStories };
              delete nextStories[story.id];
              return {
                ...prev,
                saved: prev.saved.filter((id) => id !== story.id),
                savedStories: nextStories,
              };
            });
          },
        },
      });
    },
    [commitState, state.saved],
  );

  // Dual write (D-23): the 5.1 view for the dialog and alpha storage, the core profile for the
  // engine and the core ledger.
  const writeTuning = useCallback(
    (patch: Partial<TuningConfig>, reason: string, actor: TuningActor): void => {
      // Read and advance the eager ref so two changes in one event both reach the core profile.
      const nextLegacy = normalizeTuning({ ...stateRef.current.tuning, ...patch });
      stateRef.current = { ...stateRef.current, tuning: nextLegacy };
      commitState((prev) => {
        const merged = normalizeTuning({ ...prev.tuning, ...patch });
        const code = encodeTuningCode(merged);
        const ledger = [
          { at: new Date().toISOString(), actor: 'user' as const, reason, code },
          ...prev.tuning.ledger,
        ].slice(0, 20);
        return { ...prev, tuning: { ...merged, ledger } };
      });
      coreTuningStore.update((p) => legacyToCore(nextLegacy, p), reason, actor);
    },
    [commitState, coreTuningStore],
  );

  const updateTuning = useCallback(
    (patch: Partial<TuningConfig>, reason: string): void => writeTuning(patch, reason, 'user'),
    [writeTuning],
  );

  // A core-side change (rollback, code import, a core-only action) brings the 5.1 view along.
  useEffect(() => {
    if (!legacyViewChanged(coreTuning, stateRef.current.tuning)) return;
    commitState((prev) => ({ ...prev, tuning: coreToLegacyView(coreTuning, prev.tuning) }));
  }, [commitState, coreTuning]);

  const actions = useMemo(
    () =>
      createBoardActions({
        getWatches: () => stateRef.current.w,
        getMuted: () => stateRef.current.tuning.mutedTopics,
        commitWatches: (next) => {
          stateRef.current = { ...stateRef.current, w: next };
          commitState((prev) => ({ ...prev, w: next }));
        },
        commitMuted: (next, reason) => {
          const cur = stateRef.current;
          stateRef.current = { ...cur, tuning: { ...cur.tuning, mutedTopics: next } };
          updateTuning({ mutedTopics: next }, reason);
        },
        nameOf: (id) => hubSignalsRef.current.find((sig) => sig.id === id)?.name,
        // The live engine owns the store (leader election); the stub has none.
        db: live,
        engine: live,
        toast: {
          undo: (text, reason, run) => {
            showUndoToast(text, reason, run);
          },
          plain: (text) => {
            showToast(text);
          },
        },
        now: () => Date.now(),
        ulid: ledgerId,
        scope: live?.scope() ?? 'guest',
      }),
    [commitState, live, updateTuning],
  );

  const togglePauseWatch = useCallback(
    (watchId: string): void => {
      commitState((prev) => ({
        ...prev,
        w: prev.w.map((w) => (w.id === watchId ? { ...w, paused: !w.paused } : w)),
      }));
    },
    [commitState],
  );

  const setWatchMode = useCallback(
    (watchId: string, mode: WatchChannel): void => {
      commitState((prev) => ({
        ...prev,
        w: prev.w.map((w) => (w.id === watchId ? { ...w, mode } : w)),
      }));
    },
    [commitState],
  );

  const addWatch = useCallback(
    (name: string, kind: string, mode: WatchChannel = 'Daily brief'): void => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const id = `custom-${Date.now()}`;
      commitState((prev) => ({
        ...prev,
        w: [
          { id, name: trimmed, kind, source: 'Custom watch', mode, paused: false, original: false },
          ...prev.w,
        ],
      }));
      showToast(`Added watch: ${trimmed}`);
    },
    [commitState],
  );

  const upsertWatch = useCallback(
    (watch: WorkspaceWatch): void => {
      commitState((prev) => {
        const exists = prev.w.some((w) => w.id === watch.id);
        return {
          ...prev,
          w: exists
            ? prev.w.map((w) => (w.id === watch.id ? { ...w, ...watch, paused: false } : w))
            : [...prev.w, { ...watch, paused: false }],
        };
      });
    },
    [commitState],
  );

  const removeWatch = useCallback(
    (watchId: string): void => {
      const removed = state.w.find((w) => w.id === watchId);
      if (!removed) return;
      commitState((prev) => ({
        ...prev,
        w: prev.w.filter((w) => w.id !== watchId),
      }));
      showToast(`Removed ${removed.name}`, {
        action: {
          label: 'Undo',
          onClick: () =>
            commitState((prev) => ({
              ...prev,
              w: [removed, ...prev.w],
            })),
        },
      });
    },
    [commitState, state.w],
  );

  const toggleQuietHours = useCallback((): void => {
    commitState((prev) => ({ ...prev, quiet: !prev.quiet }));
  }, [commitState]);

  const setAlertLimit = useCallback(
    (limit: number): void => {
      const clamped = Math.max(1, Math.min(10, Math.round(limit)));
      commitState((prev) => ({ ...prev, limit: clamped }));
    },
    [commitState],
  );

  const setLocaleById = useCallback(
    (cityId: 'nyc' | 'chicago' | 'sf'): void => {
      const locale = normalizeLocale(cityId);
      commitState((prev) => ({ ...prev, city: cityId, locale, localeUpdatedAt: Date.now() }));
      showToast(`Location set to ${locale.name}`);
    },
    [commitState],
  );

  const setLocale = useCallback(
    (locale: WorkspaceLocale, units?: WeatherUnits): void => {
      const normalized = normalizeLocale(locale);
      commitState((prev) => ({
        ...prev,
        city: normalized.presetKey ?? normalized.id,
        locale: normalized,
        ...(units ? { units } : {}),
        localeUpdatedAt: Date.now(),
      }));
    },
    [commitState],
  );

  const applySyncedLocale = useCallback(
    (locale: WorkspaceLocale, units: WeatherUnits, updatedAt: number): void => {
      const normalized = normalizeLocale(locale);
      commitState((prev) => ({
        ...prev,
        city: normalized.presetKey ?? normalized.id,
        locale: normalized,
        units,
        localeUpdatedAt: updatedAt,
      }));
    },
    [commitState],
  );

  const setUnits = useCallback(
    (units: WeatherUnits): void => {
      commitState((prev) => ({ ...prev, units, localeUpdatedAt: Date.now() }));
    },
    [commitState],
  );

  const applyPreset = useCallback(
    (presetId: Exclude<TuningPresetId, 'custom'>): void => {
      const p = TUNING_PRESETS[presetId];
      writeTuning(
        {
          preset: presetId,
          depth: p.depth,
          halfLife: p.halfLife,
          diversity: p.diversity,
          dropCap: p.dropCap,
          mindfulGate: p.mindfulGate,
          essentialOnly: p.essentialOnly,
          stillMotion: p.stillMotion,
        },
        `Switched preset to ${p.label}`,
        'preset',
      );
      showToast(`Mode preset: ${p.label}`);
    },
    [writeTuning],
  );

  const importTuningCode = useCallback(
    (code: string): boolean => {
      // Both the core `DF-TUNE-v1:{…}` and the 5.1 `DF-TUNE-v1::…` formats; the 5.1 view follows.
      if (!coreTuningStore.importCode(code)) {
        showToast('Invalid code — expected a DF-TUNE-v1 code');
        return false;
      }
      showToast('Applied DF-TUNE-v1 tuning profile');
      return true;
    },
    [coreTuningStore],
  );

  const togglePrivacy = useCallback((): void => {
    const next = !state.tuning.privacy;
    updateTuning({ privacy: next }, next ? 'Enabled Privacy Curtain' : 'Disabled Privacy Curtain');
    showToast(next ? 'Privacy curtain enabled' : 'Privacy curtain off');
  }, [state.tuning.privacy, updateTuning]);

  const value = useMemo<BoardContextValue>(
    () => ({
      state,
      ranked,
      entries,
      shelvedEntries,
      focusedEntry,
      allStories,
      bookmarks,
      weather,
      feedStatus,
      activeCount: entries.length,
      inBriefCount: allStories.length,
      filteredTotal,
      mutedCount: countReason(shelvedEntries, 'muted'),
      essentialHiddenCount: countReason(shelvedEntries, 'essential-only'),
      outsideCount: candidateSet.outsideIds.length,
      boardKey: candidateSet.boardKey,
      engineStatus,
      engineFailure,
      coldStartDay,
      engineVersion: rankedVersion,
      livePort: live,
      attachBoardRoot,
      hubSignals,
      setHubSignals,
      setMessengerSignals,
      focusWatch,
      stepFocus,
      refreshFeeds,
      toggleBookmark,
      isBookmarked,
      togglePinWatch: actions.togglePin,
      muteTopic24h: actions.mute24h,
      unmuteTopic: actions.unmute,
      togglePauseWatch,
      snoozeWatch: actions.snooze,
      unsnoozeWatch: actions.unsnooze,
      shelveWatch: actions.shelve,
      unshelveWatch: actions.unshelve,
      setWatchPrivate: actions.setPrivate,
      revertBoardAction: actions.revert,
      setWatchMode,
      addWatch,
      upsertWatch,
      removeWatch,
      toggleQuietHours,
      setAlertLimit,
      setLocaleById,
      setLocale,
      applySyncedLocale,
      setUnits,
      updateTuning,
      applyPreset,
      importTuningCode,
      togglePrivacy,
      coreTuning,
      coreTuningStore,
    }),
    [
      state,
      ranked,
      entries,
      shelvedEntries,
      focusedEntry,
      allStories,
      bookmarks,
      weather,
      feedStatus,
      filteredTotal,
      candidateSet,
      engineStatus,
      engineFailure,
      coldStartDay,
      rankedVersion,
      live,
      attachBoardRoot,
      hubSignals,
      focusWatch,
      stepFocus,
      refreshFeeds,
      toggleBookmark,
      isBookmarked,
      actions,
      togglePauseWatch,
      setWatchMode,
      addWatch,
      upsertWatch,
      removeWatch,
      toggleQuietHours,
      setAlertLimit,
      setLocaleById,
      setLocale,
      applySyncedLocale,
      setUnits,
      updateTuning,
      applyPreset,
      importTuningCode,
      togglePrivacy,
      coreTuning,
      coreTuningStore,
    ],
  );

  return <BoardContext.Provider value={value}>{children}</BoardContext.Provider>;
}

export function useBoard(): BoardContextValue {
  const ctx = useContext(BoardContext);
  if (!ctx) throw new Error('useBoard() must be used inside <BoardProvider>.');
  return ctx;
}
