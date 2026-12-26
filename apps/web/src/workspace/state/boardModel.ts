/**
 * The board's data model, defaults and pure builders (split from `boardStore.tsx` for the 800-line
 * cap): Watch and story types, the default catalog, persisted-state loading (with the D-32 rename),
 * per-Watch stories, Hub-signal entries and ranked-entry assembly. Nothing here touches React.
 */

import type { AnyFormInput } from '@dayflow/forms';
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
import { STORAGE_KEYS, type WorkspaceStorage, workspaceStorage } from './storage';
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
  /** Forms that show a promoted signal. */
  readonly forms?: readonly AnyFormInput[];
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
  readonly localeUpdatedAt?: number;
  readonly w: readonly WorkspaceWatch[];
  readonly saved: readonly string[];
  readonly savedStories: Readonly<Record<string, WorkspaceStory>>;
  readonly limit: number;
  readonly start: string;
  readonly end: string;
  readonly quiet: boolean;
  readonly tuning: TuningConfig;
}

export const subscribeStorageAccount = (onChange: () => void): (() => void) =>
  workspaceStorage.subscribe(onChange);

export const getStorageAccountId = (): string | null => workspaceStorage.getAccountId();

export const nullAccountId = (): string | null => null;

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
    source: 'BrooklynVegan · Consequence',
    mode: 'Alert me',
    desk: 'music',
    original: true,
  },
  {
    id: '1',
    name: 'Ethereum',
    kind: 'Fintech',
    source: 'Ethereum · GitHub',
    mode: 'Daily brief',
    desk: 'ethereum',
    original: true,
  },
  {
    id: '2',
    name: 'Prediction markets',
    kind: 'Markets',
    source: 'Polymarket · Live',
    mode: 'Daily brief',
    desk: 'markets',
    original: true,
  },
  {
    id: '3',
    name: 'Music production',
    kind: 'Creators',
    source: 'MusicRadar · Synthtopia',
    mode: 'Daily brief',
    desk: 'creators',
    original: true,
  },
  {
    id: '4',
    name: 'Space & science',
    kind: 'Space',
    source: 'NASA · Spaceflight Now',
    mode: 'Daily brief',
    desk: 'space',
    original: true,
  },
  {
    id: 'solana',
    name: 'Solana',
    kind: 'Fintech',
    source: 'Agave · GitHub',
    mode: 'Daily brief',
    desk: 'solana',
    original: true,
  },
];

const DEFAULT_WATCH_BY_ID = new Map(DEFAULT_WATCHES.map((w) => [w.id, w] as const));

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

const upgradeDefaultWatchDesk = (watch: WorkspaceWatch): WorkspaceWatch => {
  const renamed = renameWeatherWatch(watch);
  if (renamed.desk) return renamed;
  const def = DEFAULT_WATCH_BY_ID.get(renamed.id);
  if (!def?.desk) return renamed;
  return {
    ...renamed,
    desk: def.desk,
    source: def.source,
  };
};

export function loadPersistedBoard(
  store: WorkspaceStorage = workspaceStorage,
): PersistedBoardState {
  const base = defaultPersistedBoard();
  const stored = store.getJson<Record<string, unknown> | null>(STORAGE_KEYS.board, null);
  const standaloneTuning = store.getJson<unknown>(STORAGE_KEYS.tuning, null);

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
        .map(upgradeDefaultWatchDesk)
    : base.w;
  const rawUnits = stored['units'];
  const units: WeatherUnits =
    rawUnits === 'imperial' || rawUnits === 'metric' || rawUnits === 'auto' ? rawUnits : 'auto';
  const rawLocaleUpdatedAt = stored['localeUpdatedAt'];
  const localeUpdatedAt =
    typeof rawLocaleUpdatedAt === 'number' &&
    Number.isFinite(rawLocaleUpdatedAt) &&
    rawLocaleUpdatedAt > 0
      ? rawLocaleUpdatedAt
      : undefined;

  return {
    city: locale.presetKey ?? locale.id,
    locale,
    units,
    ...(localeUpdatedAt !== undefined ? { localeUpdatedAt } : {}),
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

/** Each Watch's stories, newest first: live desk entries, live weather, or honest syncing state. */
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
      const hasReading = weather.isLive && weather.temp !== null;
      list.push({
        id: 'weather-current',
        parentId: watch.id,
        watchName: watch.name,
        kind: watch.kind,
        source: 'Open-Meteo',
        mode: watch.mode,
        headline: hasReading
          ? `${weather.temp}${weather.unitSymbol} · ${weather.condition}`
          : weather.condition,
        dek: hasReading
          ? `Feels like ${weather.feelsLike ?? weather.temp}${weather.unitSymbol} in ${localeName}. ${weather.precipPct ?? 0}% precip chance.`
          : `Live Open-Meteo conditions for ${localeName}.`,
        age: hasReading ? 'Live' : weather.status === 'loading' ? 'Syncing' : 'Offline',
        timestamp: now,
        isLive: hasReading,
      });
    } else {
      const topicKey = watch.desk ?? watch.id;
      const matching = liveFeeds.filter((g) => g.topic === topicKey);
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
      list.push({
        id: `${watch.id}-live-wait`,
        parentId: watch.id,
        watchName: watch.name,
        kind: watch.kind,
        source: watch.source,
        mode: watch.mode,
        headline: `Waiting for live ${watch.name.toLowerCase()} updates`,
        dek: `Connected to live feed (${watch.source}); no recent items returned yet.`,
        age: 'Live',
        timestamp: now - 3_600_000,
        isLive: false,
      });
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
        ...(sig.forms ? { forms: sig.forms } : {}),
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
      filteredCount: stories.filter((s) => s.isLive).length,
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
