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
} from 'react';
import {
  fallbackWeather,
  fetchLiveNews,
  fetchLiveWeather,
  type LiveFeedGroup,
  type LiveWeatherSnapshot,
  normalizeLocale,
  type WeatherUnits,
  type WorkspaceLocale,
} from '../api/newsApi';
import type { PromotedHubSignal } from '../hub/hubSalience';
import { showToast } from '../ui/Toast';
import {
  alphaStubBoardEngine,
  type BoardEnginePort,
  type BoardRankCandidate,
  type RankedBoardItem,
  type RankedBoardSnapshot,
} from './boardEnginePort';
import { STORAGE_KEYS, workspaceStorage } from './storage';
import {
  decodeTuningCode,
  defaultTuning,
  encodeTuningCode,
  normalizeTuning,
  TUNING_PRESETS,
  type TuningConfig,
  type TuningPresetId,
} from './tuningCodec';

export type WatchChannel = 'Board only' | 'Daily brief' | 'Alert me';

export interface WorkspaceWatch {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly source: string;
  readonly mode: WatchChannel;
  readonly skip?: string;
  readonly paused?: boolean;
  readonly pinned?: boolean;
  readonly snoozedUntil?: number | null;
  readonly desk?: string;
  readonly original?: boolean;
}

export interface WorkspaceStory {
  readonly id: string;
  readonly parentId: string;
  readonly watchName: string;
  readonly kind: string;
  readonly source: string;
  readonly mode: WatchChannel;
  readonly headline: string;
  readonly dek: string;
  readonly age: string;
  readonly timestamp: number;
  readonly url?: string;
  readonly image?: string;
  readonly urgent?: boolean;
  readonly isLive?: boolean;
}

export interface RankedWatchEntry {
  readonly watch: WorkspaceWatch;
  readonly rankItem: RankedBoardItem;
  readonly stories: readonly WorkspaceStory[];
  readonly leadStory: WorkspaceStory | null;
  readonly filteredCount: number;
}

interface PersistedBoardState {
  readonly city: string;
  readonly locale: WorkspaceLocale;
  readonly units: WeatherUnits;
  readonly w: readonly WorkspaceWatch[];
  readonly saved: readonly string[];
  readonly savedStories: Readonly<Record<string, WorkspaceStory>>;
  readonly limit: number;
  readonly start: string;
  readonly end: string;
  readonly quiet: boolean;
  readonly tuning: TuningConfig;
}

const DEFAULT_WATCHES: readonly WorkspaceWatch[] = [
  {
    id: 'local',
    name: 'Around town',
    kind: 'Around town',
    source: 'Local desk',
    mode: 'Alert me',
    desk: 'local',
    original: true,
  },
  {
    id: 'weather',
    name: 'Weather',
    kind: 'Weather',
    source: 'Open-Meteo',
    mode: 'Daily brief',
    desk: 'weather',
    original: true,
  },
  {
    id: 'world',
    name: 'World news',
    kind: 'World news',
    source: 'World desk',
    mode: 'Daily brief',
    desk: 'world',
    original: true,
  },
  {
    id: 'culture',
    name: 'Culture',
    kind: 'Culture',
    source: 'Culture desk',
    mode: 'Daily brief',
    desk: 'culture',
    original: true,
  },
  {
    id: 'fintech',
    name: 'Fintech & money',
    kind: 'Fintech',
    source: 'Markets desk',
    mode: 'Daily brief',
    desk: 'fintech',
    original: true,
  },
  {
    id: 'social',
    name: 'Social',
    kind: 'Social',
    source: 'Social desk',
    mode: 'Board only',
    desk: 'social',
    original: true,
  },
  {
    id: 'tech',
    name: 'Tech & work',
    kind: 'Tech & work',
    source: 'Tech desk',
    mode: 'Daily brief',
    desk: 'tech',
    original: true,
  },
  {
    id: '0',
    name: 'Live music',
    kind: 'Music',
    source: 'Instagram',
    mode: 'Alert me',
    original: true,
  },
  {
    id: '1',
    name: 'Ethereum',
    kind: 'Fintech',
    source: 'GitHub',
    mode: 'Daily brief',
    original: true,
  },
  {
    id: '2',
    name: 'Prediction markets',
    kind: 'Markets',
    source: 'Market desk',
    mode: 'Daily brief',
    original: true,
  },
  {
    id: '3',
    name: 'Music production',
    kind: 'Creators',
    source: 'YouTube',
    mode: 'Daily brief',
    original: true,
  },
  {
    id: '4',
    name: 'Space & science',
    kind: 'Space',
    source: 'NASA',
    mode: 'Daily brief',
    original: true,
  },
  {
    id: 'solana',
    name: 'Solana',
    kind: 'Fintech',
    source: 'GitHub',
    mode: 'Daily brief',
    original: true,
  },
];

const SAMPLE_STORIES: Readonly<
  Record<string, { headline: string; dek: string; age: string; urgent?: boolean; filtered: number }>
> = {
  '0': {
    headline: 'Nova Nights moved to 8:30 PM',
    dek: 'Doors open one hour later at The Echo. Original tickets still apply.',
    age: '12m ago',
    urgent: true,
    filtered: 42,
  },
  '1': {
    headline: 'New Ethereum client release',
    dek: 'Geth publishes a new stable build with node synchronization fixes.',
    age: '38m ago',
    filtered: 26,
  },
  '2': {
    headline: 'Fed decision market changes its cutoff',
    dek: 'The contract now closes 30 minutes earlier; settlement source unchanged.',
    age: '1h ago',
    filtered: 35,
  },
  '3': {
    headline: 'Inside Maya’s home studio',
    dek: 'A 24-minute breakdown of her latest beat, from sample to mix.',
    age: '2h ago',
    filtered: 17,
  },
  '4': {
    headline: 'A new launch window opens Friday',
    dek: 'The next Earth observation mission has a revised schedule subject to weather.',
    age: '3h ago',
    filtered: 8,
  },
  solana: {
    headline: 'Validator software release improves snapshot recovery',
    dek: 'Release notes detail faster restart checkpoints for mainnet operators.',
    age: '4h ago',
    filtered: 14,
  },
};

function formatRelativeAge(timestamp: number | null, now = Date.now()): string {
  if (!timestamp || !Number.isFinite(timestamp)) return 'Today';
  const diffMin = Math.max(1, Math.round((now - timestamp) / 60_000));
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  return `${diffDay}d ago`;
}

function defaultPersistedBoard(): PersistedBoardState {
  const locale = normalizeLocale('nyc');
  return {
    city: locale.id,
    locale,
    units: 'auto',
    w: [...DEFAULT_WATCHES],
    saved: [],
    savedStories: {},
    limit: 3,
    start: '22:00',
    end: '07:00',
    quiet: true,
    tuning: defaultTuning(),
  };
}

function loadPersistedBoard(): PersistedBoardState {
  const base = defaultPersistedBoard();
  const stored = workspaceStorage.getJson<Record<string, unknown> | null>(STORAGE_KEYS.board, null);
  const standaloneTuning = workspaceStorage.getJson<unknown>(STORAGE_KEYS.tuning, null);

  if (!stored || typeof stored !== 'object') {
    return {
      ...base,
      tuning: normalizeTuning(standaloneTuning),
    };
  }

  const locale = normalizeLocale(stored['locale'] ?? stored['city']);
  const rawWatches = Array.isArray(stored['w'])
    ? (stored['w'] as WorkspaceWatch[]).filter((item) => item && typeof item.id === 'string')
    : base.w;
  const rawUnits = stored['units'];
  const units: WeatherUnits =
    rawUnits === 'imperial' || rawUnits === 'metric' || rawUnits === 'auto' ? rawUnits : 'auto';

  return {
    city: locale.presetKey ?? locale.id,
    locale,
    units,
    w: rawWatches.length > 0 ? rawWatches : base.w,
    saved: Array.isArray(stored['saved']) ? (stored['saved'] as string[]) : [],
    savedStories:
      stored['savedStories'] && typeof stored['savedStories'] === 'object'
        ? (stored['savedStories'] as Record<string, WorkspaceStory>)
        : {},
    limit: Math.max(1, Math.min(10, Number(stored['limit']) || base.limit)),
    start: typeof stored['start'] === 'string' ? stored['start'] : base.start,
    end: typeof stored['end'] === 'string' ? stored['end'] : base.end,
    quiet: stored['quiet'] === undefined ? base.quiet : Boolean(stored['quiet']),
    tuning: normalizeTuning(stored['tuning'] ?? standaloneTuning),
  };
}

export interface BoardContextValue {
  readonly state: PersistedBoardState;
  readonly ranked: RankedBoardSnapshot;
  readonly entries: readonly RankedWatchEntry[];
  readonly focusedEntry: RankedWatchEntry | null;
  readonly allStories: readonly WorkspaceStory[];
  readonly bookmarks: readonly WorkspaceStory[];
  readonly weather: LiveWeatherSnapshot;
  readonly feedStatus: 'live' | 'syncing' | 'sample';
  readonly activeCount: number;
  readonly inBriefCount: number;
  readonly filteredTotal: number;
  readonly mutedCount: number;
  readonly essentialHiddenCount: number;
  readonly hubSignals: readonly PromotedHubSignal[];
  readonly setHubSignals: (signals: readonly PromotedHubSignal[]) => void;
  readonly focusWatch: (id: string) => void;
  readonly stepFocus: (delta: -1 | 1) => void;
  readonly refreshFeeds: () => Promise<void>;
  readonly toggleBookmark: (story: WorkspaceStory) => void;
  readonly isBookmarked: (storyId: string) => boolean;
  readonly togglePinWatch: (watchId: string) => void;
  readonly muteTopic24h: (watchId: string) => void;
  readonly unmuteTopic: (watchId: string) => void;
  readonly togglePauseWatch: (watchId: string) => void;
  readonly setWatchMode: (watchId: string, mode: WatchChannel) => void;
  readonly addWatch: (name: string, kind: string, mode?: WatchChannel) => void;
  readonly upsertWatch: (watch: WorkspaceWatch) => void;
  readonly removeWatch: (watchId: string) => void;
  readonly toggleQuietHours: () => void;
  readonly setAlertLimit: (limit: number) => void;
  readonly setLocaleById: (cityId: 'nyc' | 'chicago' | 'sf') => void;
  readonly setLocale: (locale: WorkspaceLocale) => void;
  readonly setUnits: (units: WeatherUnits) => void;
  readonly updateTuning: (patch: Partial<TuningConfig>, reason: string) => void;
  readonly applyPreset: (presetId: Exclude<TuningPresetId, 'custom'>) => void;
  readonly importTuningCode: (code: string) => boolean;
  readonly togglePrivacy: () => void;
}

const BoardContext = createContext<BoardContextValue | null>(null);

export interface BoardProviderProps {
  readonly engine?: BoardEnginePort;
  readonly children: ReactNode;
}

export function BoardProvider({
  engine = alphaStubBoardEngine,
  children,
}: BoardProviderProps): JSX.Element {
  const [state, setState] = useState<PersistedBoardState>(loadPersistedBoard);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [liveFeeds, setLiveFeeds] = useState<readonly LiveFeedGroup[]>([]);
  const [weather, setWeather] = useState<LiveWeatherSnapshot>(() =>
    fallbackWeather(state.locale, state.units),
  );
  const [feedStatus, setFeedStatus] = useState<'live' | 'syncing' | 'sample'>('syncing');
  const [hubSignals, setHubSignals] = useState<readonly PromotedHubSignal[]>([]);
  const fetchIdRef = useRef(0);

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

  const refreshFeeds = useCallback(async (): Promise<void> => {
    const id = ++fetchIdRef.current;
    setFeedStatus('syncing');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    try {
      const [newsResult, weatherResult] = await Promise.allSettled([
        fetchLiveNews(state.locale, controller.signal),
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
        setWeather(fallbackWeather(state.locale, state.units));
      }
      setFeedStatus(gotLive ? 'live' : 'sample');
    } finally {
      clearTimeout(timer);
    }
  }, [state.locale, state.units]);

  useEffect(() => {
    void refreshFeeds();
  }, [refreshFeeds]);

  const storiesByWatch = useMemo(() => {
    const map = new Map<string, WorkspaceStory[]>();
    const now = Date.now();

    for (const watch of state.w) {
      const list: WorkspaceStory[] = [];
      if (watch.id === 'weather') {
        list.push({
          id: 'weather-current',
          parentId: watch.id,
          watchName: watch.name,
          kind: watch.kind,
          source: weather.isLive ? 'Open-Meteo' : 'Sample',
          mode: watch.mode,
          headline: `${weather.temp}${weather.unitSymbol} · ${weather.condition}`,
          dek: `Feels like ${weather.feelsLike}${weather.unitSymbol} in ${state.locale.name}. ${weather.precipPct}% precip chance.`,
          age: weather.isLive ? 'Live' : 'Sample',
          timestamp: now,
          isLive: weather.isLive,
        });
      } else if (watch.desk) {
        const matching = liveFeeds.filter((g) => g.topic === watch.desk);
        for (const group of matching) {
          for (const [idx, entry] of group.entries.entries()) {
            const ts = entry.date ?? now - idx * 600_000;
            list.push({
              id: `${watch.id}-${group.source}-${idx}`,
              parentId: watch.id,
              watchName: watch.name,
              kind: watch.kind,
              source: group.source,
              mode: watch.mode,
              headline: entry.title,
              dek: entry.excerpt ?? `${group.beat} update from ${group.source}.`,
              age: formatRelativeAge(entry.date, now),
              timestamp: ts,
              url: entry.url,
              ...(entry.image ? { image: entry.image } : {}),
              isLive: true,
            });
          }
        }
      }

      if (list.length === 0) {
        const sample = SAMPLE_STORIES[watch.id];
        if (sample) {
          list.push({
            id: `${watch.id}-sample`,
            parentId: watch.id,
            watchName: watch.name,
            kind: watch.kind,
            source: watch.source,
            mode: watch.mode,
            headline: sample.headline,
            dek: sample.dek,
            age: sample.age,
            timestamp: now - 1_800_000,
            ...(sample.urgent ? { urgent: true } : {}),
          });
        } else {
          list.push({
            id: `${watch.id}-watch`,
            parentId: watch.id,
            watchName: watch.name,
            kind: watch.kind,
            source: watch.source,
            mode: watch.mode,
            headline: `${watch.name} watch active`,
            dek: `Monitoring ${watch.source} in ${watch.mode} mode.`,
            age: 'Standing by',
            timestamp: now - 3_600_000,
          });
        }
      }

      list.sort((a, b) => b.timestamp - a.timestamp);
      map.set(watch.id, list);
    }
    return map;
  }, [liveFeeds, state.locale.name, state.w, weather]);

  const mutedIds = useMemo(
    () => new Set(Object.keys(state.tuning.mutedTopics)),
    [state.tuning.mutedTopics],
  );

  const { ranked, entries, essentialHiddenCount } = useMemo(() => {
    let hiddenEssential = 0;
    const candidates: BoardRankCandidate[] = [];

    for (const watch of state.w) {
      if (watch.paused || mutedIds.has(watch.id)) continue;
      if (state.tuning.essentialOnly && watch.id !== 'weather' && watch.id !== 'local') {
        hiddenEssential += 1;
        continue;
      }
      const list = storiesByWatch.get(watch.id) ?? [];
      const lead = list[0];
      candidates.push({
        id: watch.id,
        name: watch.name,
        urgent: Boolean(lead?.urgent || watch.mode === 'Alert me'),
        updateCount: list.length,
        latestAt: lead?.timestamp ?? null,
        paused: Boolean(watch.paused),
        pinned: Boolean(watch.pinned),
        snoozedUntil: watch.snoozedUntil ?? null,
      });
    }

    const watchById = new Map(state.w.map((w) => [w.id, w]));
    const hubStoriesById = new Map<string, readonly WorkspaceStory[]>();
    const masked = state.tuning.privacy;

    for (const sig of hubSignals) {
      if (mutedIds.has(sig.id)) continue;
      if (state.tuning.essentialOnly && !sig.urgent) {
        hiddenEssential += 1;
        continue;
      }
      candidates.push({
        id: sig.id,
        name: sig.name,
        urgent: sig.urgent,
        updateCount: sig.updateCount,
        latestAt: sig.latestAt,
        whyHint: masked ? 'Masked by Privacy Curtain' : sig.whyHint,
      });
      watchById.set(sig.id, {
        id: sig.id,
        name: sig.name,
        kind: sig.kind,
        source: sig.source,
        mode: sig.mode,
      });
      hubStoriesById.set(sig.id, [
        {
          id: `${sig.id}-live`,
          parentId: sig.id,
          watchName: sig.name,
          kind: sig.kind,
          source: sig.source,
          mode: sig.mode,
          headline: masked ? '••••' : sig.headline,
          dek: masked ? 'Masked by Privacy Curtain' : sig.dek,
          age: sig.age,
          timestamp: sig.latestAt,
          ...(sig.url ? { url: sig.url } : {}),
          urgent: sig.urgent,
          isLive: true,
        },
      ]);
    }

    const snapshot = engine.rank(candidates);
    const builtEntries: RankedWatchEntry[] = [];

    for (const rankItem of snapshot.items) {
      const watch = watchById.get(rankItem.id);
      if (!watch) continue;
      const stories = hubStoriesById.get(watch.id) ?? storiesByWatch.get(watch.id) ?? [];
      const filteredCount = SAMPLE_STORIES[watch.id]?.filtered ?? Math.max(4, stories.length * 2);
      builtEntries.push({
        watch,
        rankItem,
        stories,
        leadStory: stories[0] ?? null,
        filteredCount,
      });
    }

    return {
      ranked: snapshot,
      entries: builtEntries,
      essentialHiddenCount: hiddenEssential,
    };
  }, [
    engine,
    hubSignals,
    mutedIds,
    state.tuning.essentialOnly,
    state.tuning.privacy,
    state.w,
    storiesByWatch,
  ]);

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
        entry.stories.slice(0, state.tuning.dropCap >= 99 ? 20 : state.tuning.dropCap),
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

  const togglePinWatch = useCallback(
    (watchId: string): void => {
      const target = state.w.find((w) => w.id === watchId);
      if (!target) return;
      const nextPinned = !target.pinned;
      commitState((prev) => ({
        ...prev,
        w: prev.w.map((w) => (w.id === watchId ? { ...w, pinned: nextPinned } : w)),
      }));
      showToast(nextPinned ? `Pinned ${target.name} as hero` : `Unpinned ${target.name}`, {
        action: {
          label: 'Undo',
          onClick: () =>
            commitState((prev) => ({
              ...prev,
              w: prev.w.map((w) => (w.id === watchId ? { ...w, pinned: !nextPinned } : w)),
            })),
        },
      });
    },
    [commitState, state.w],
  );

  const updateTuning = useCallback(
    (patch: Partial<TuningConfig>, reason: string): void => {
      commitState((prev) => {
        const merged = normalizeTuning({ ...prev.tuning, ...patch });
        const code = encodeTuningCode(merged);
        const ledger = [
          { at: new Date().toISOString(), actor: 'user' as const, reason, code },
          ...prev.tuning.ledger,
        ].slice(0, 20);
        return {
          ...prev,
          tuning: { ...merged, ledger },
        };
      });
    },
    [commitState],
  );

  const muteTopic24h = useCallback(
    (watchId: string): void => {
      const target = state.w.find((w) => w.id === watchId);
      const until = Date.now() + 24 * 3_600_000;
      const prevMuted = state.tuning.mutedTopics;
      updateTuning(
        { mutedTopics: { ...prevMuted, [watchId]: until } },
        `Muted ${target?.name ?? watchId} for 24h`,
      );
      showToast(`Muted ${target?.name ?? watchId} for 24 hours`, {
        action: {
          label: 'Undo',
          onClick: () =>
            updateTuning({ mutedTopics: prevMuted }, `Unmuted ${target?.name ?? watchId}`),
        },
      });
    },
    [state.tuning.mutedTopics, state.w, updateTuning],
  );

  const unmuteTopic = useCallback(
    (watchId: string): void => {
      const nextMuted = { ...state.tuning.mutedTopics };
      delete nextMuted[watchId];
      updateTuning({ mutedTopics: nextMuted }, `Unmuted ${watchId}`);
      showToast('Topic restored to board');
    },
    [state.tuning.mutedTopics, updateTuning],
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
      commitState((prev) => ({ ...prev, city: cityId, locale }));
      showToast(`Location set to ${locale.name}`);
    },
    [commitState],
  );

  const setLocale = useCallback(
    (locale: WorkspaceLocale): void => {
      const normalized = normalizeLocale(locale);
      commitState((prev) => ({
        ...prev,
        city: normalized.presetKey ?? normalized.id,
        locale: normalized,
      }));
    },
    [commitState],
  );

  const setUnits = useCallback(
    (units: WeatherUnits): void => {
      commitState((prev) => ({ ...prev, units }));
    },
    [commitState],
  );

  const applyPreset = useCallback(
    (presetId: Exclude<TuningPresetId, 'custom'>): void => {
      const p = TUNING_PRESETS[presetId];
      updateTuning(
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
      );
      showToast(`Mode preset: ${p.label}`);
    },
    [updateTuning],
  );

  const importTuningCode = useCallback(
    (code: string): boolean => {
      const parsed = decodeTuningCode(code);
      if (!parsed) {
        showToast('Invalid code — expected DF-TUNE-v1::...');
        return false;
      }
      updateTuning(parsed, 'Imported DF-TUNE-v1 profile');
      showToast('Applied DF-TUNE-v1 tuning profile');
      return true;
    },
    [updateTuning],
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
      focusedEntry,
      allStories,
      bookmarks,
      weather,
      feedStatus,
      activeCount: entries.length,
      inBriefCount: allStories.length,
      filteredTotal,
      mutedCount: mutedIds.size,
      essentialHiddenCount,
      hubSignals,
      setHubSignals,
      focusWatch,
      stepFocus,
      refreshFeeds,
      toggleBookmark,
      isBookmarked,
      togglePinWatch,
      muteTopic24h,
      unmuteTopic,
      togglePauseWatch,
      setWatchMode,
      addWatch,
      upsertWatch,
      removeWatch,
      toggleQuietHours,
      setAlertLimit,
      setLocaleById,
      setLocale,
      setUnits,
      updateTuning,
      applyPreset,
      importTuningCode,
      togglePrivacy,
    }),
    [
      state,
      ranked,
      entries,
      focusedEntry,
      allStories,
      bookmarks,
      weather,
      feedStatus,
      filteredTotal,
      mutedIds.size,
      essentialHiddenCount,
      hubSignals,
      focusWatch,
      stepFocus,
      refreshFeeds,
      toggleBookmark,
      isBookmarked,
      togglePinWatch,
      muteTopic24h,
      unmuteTopic,
      togglePauseWatch,
      setWatchMode,
      addWatch,
      upsertWatch,
      removeWatch,
      toggleQuietHours,
      setAlertLimit,
      setLocaleById,
      setLocale,
      setUnits,
      updateTuning,
      applyPreset,
      importTuningCode,
      togglePrivacy,
    ],
  );

  return <BoardContext.Provider value={value}>{children}</BoardContext.Provider>;
}

export function useBoard(): BoardContextValue {
  const ctx = useContext(BoardContext);
  if (!ctx) throw new Error('useBoard() must be used inside <BoardProvider>.');
  return ctx;
}
