/**
 * The board's data model, defaults and pure builders (split from `boardStore.tsx` for the 800-line
 * cap): Watch and story types, the default catalog, persisted-state loading (with the D-32 rename),
 * per-Watch stories, Hub-signal entries and ranked-entry assembly. Nothing here touches React.
 */

import {
  type LiveFeedGroup,
  type LiveWeatherSnapshot,
  normalizeLocale,
  type WeatherUnits,
  type WorkspaceLocale,
} from '../api/newsApi';
import { WEATHER_DAY_NAME } from '../board/watchBindings';
import type { PromotedHubSignal } from '../hub/hubSalience';
import type { RankedPartition, ShelfReason } from './boardCandidates';
import type { RankedBoardItem } from './boardEnginePort';
import { STORAGE_KEYS, workspaceStorage } from './storage';
import { defaultTuning, normalizeTuning, type TuningConfig } from './tuningCodec';

/** The pre-D-32 default name of the Weather Watch. */
export const LEGACY_WEATHER_NAME = 'Weather';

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
  /** Put on the calm shelf by the user (05-14); the engine still sees it, flagged shelved. */
  readonly shelved?: boolean;
  /** Flagged private by the user (05-14); masked under the Privacy Curtain from 05-25. */
  readonly private?: boolean;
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
  /** Why this entry is on the shelf (user action or the engine's calm shelf); absent when on the board. */
  readonly shelfReason?: ShelfReason;
}

export interface PersistedBoardState {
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

export const DEFAULT_WATCHES: readonly WorkspaceWatch[] = [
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
    name: WEATHER_DAY_NAME,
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

export const SAMPLE_STORIES: Readonly<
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

export function formatRelativeAge(timestamp: number | null, now = Date.now()): string {
  if (!timestamp || !Number.isFinite(timestamp)) return 'Today';
  const diffMin = Math.max(1, Math.round((now - timestamp) / 60_000));
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  return `${diffDay}d ago`;
}

export function defaultPersistedBoard(): PersistedBoardState {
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

/**
 * D-32: the Weather Watch is presented as "Weather & day". One-way and only for the untouched
 * default name, so a name the user chose is never overwritten.
 */
export const renameWeatherWatch = (watch: WorkspaceWatch): WorkspaceWatch =>
  watch.id === 'weather' && watch.name === LEGACY_WEATHER_NAME
    ? { ...watch, name: WEATHER_DAY_NAME }
    : watch;

export function loadPersistedBoard(): PersistedBoardState {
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
    ? (stored['w'] as WorkspaceWatch[])
        .filter((item) => item && typeof item.id === 'string')
        .map(renameWeatherWatch)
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

export interface StoriesArgs {
  readonly watches: readonly WorkspaceWatch[];
  readonly liveFeeds: readonly LiveFeedGroup[];
  readonly weather: LiveWeatherSnapshot;
  readonly localeName: string;
  readonly now: number;
}

/** Each Watch's stories, newest first: live desk entries, the weather reading, or a sample. */
export function buildStoriesByWatch({
  watches,
  liveFeeds,
  weather,
  localeName,
  now,
}: StoriesArgs): ReadonlyMap<string, readonly WorkspaceStory[]> {
  const map = new Map<string, WorkspaceStory[]>();

  for (const watch of watches) {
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
        dek: `Feels like ${weather.feelsLike}${weather.unitSymbol} in ${localeName}. ${weather.precipPct}% precip chance.`,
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
}

export interface HubEntries {
  readonly watchById: ReadonlyMap<string, WorkspaceWatch>;
  readonly storiesById: ReadonlyMap<string, readonly WorkspaceStory[]>;
}

/** Hub signals as board rows; the Privacy Curtain masks headline and dek before any surface sees them. */
export function buildHubEntries(
  signals: readonly PromotedHubSignal[],
  masked: boolean,
): HubEntries {
  const watchById = new Map<string, WorkspaceWatch>();
  const storiesById = new Map<string, readonly WorkspaceStory[]>();
  for (const sig of signals) {
    watchById.set(sig.id, {
      id: sig.id,
      name: sig.name,
      kind: sig.kind,
      source: sig.source,
      mode: sig.mode,
    });
    storiesById.set(sig.id, [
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
  return { watchById, storiesById };
}

export interface AssembledEntries {
  readonly entries: readonly RankedWatchEntry[];
  readonly shelvedEntries: readonly RankedWatchEntry[];
}

/** Ranked items → entries, keeping each item's shelf reason so nothing is hidden without one. */
export function assembleEntries(
  partition: RankedPartition,
  watches: readonly WorkspaceWatch[],
  storiesByWatch: ReadonlyMap<string, readonly WorkspaceStory[]>,
  hub: HubEntries,
): AssembledEntries {
  const watchById = new Map(watches.map((w) => [w.id, w] as const));
  const toEntry = (rankItem: RankedBoardItem): RankedWatchEntry | null => {
    const watch = watchById.get(rankItem.id) ?? hub.watchById.get(rankItem.id);
    if (!watch) return null;
    const stories = hub.storiesById.get(watch.id) ?? storiesByWatch.get(watch.id) ?? [];
    const reason = partition.reasons[watch.id];
    return {
      watch,
      rankItem,
      stories,
      leadStory: stories[0] ?? null,
      filteredCount: SAMPLE_STORIES[watch.id]?.filtered ?? Math.max(4, stories.length * 2),
      ...(reason !== undefined ? { shelfReason: reason } : {}),
    };
  };
  const collect = (items: readonly RankedBoardItem[]): RankedWatchEntry[] =>
    items.flatMap((item) => {
      const entry = toEntry(item);
      return entry ? [entry] : [];
    });
  return { entries: collect(partition.visible), shelvedEntries: collect(partition.shelved) };
}
