/**
 * Engine tick inputs (BOARD-02 / TUNE-03 / D-28): one `EngineTickRequest` per tick, assembled ONLY
 * from retained store data — the hourly `feed.story` volume, the newest ingest time per desk, the
 * local interaction log (Affinity, the F term) and the Weather & day horizon. Nothing here reads an
 * in-memory feed array, so a replay over the same store yields the same request.
 *
 * Queries per tick are fixed, not per Watch: one `topicVolume` over the active Time-Horizon Lens
 * span (`now − (historyDays + 1)` days — the extra day covers a window up to 24 h wide that starts
 * before the oldest history day), one `readInteractions` over the last 30 days, `firstLaunchAt`, and
 * — only when a Weather & day Watch is on the board — the sky/holiday signals for `now − 1 d … now +
 * 30 d`. `now` is injected; this module never reads an ambient clock.
 *
 * Sky encoding (solar-lunar normalizer): each day is one `sky.daylight` `interval` signal whose
 * `startsAt` is sunrise and `endsAt` is sunset (ISO). The builder takes the earliest sunrise and the
 * earliest sunset at or after `now` across those days, since the horizon only rewards an upcoming
 * edge. Holidays (nager.date normalizer) are `bool` signals anchored at 00:00 UTC of the holiday
 * date; only `v: true` rows count.
 *
 * Affinity: stored events whose kind is not a core `InteractionKind` are dropped (the store column
 * is free text); with no events every Watch reads the neutral 0.5, which the cold-start weights zero
 * before day 7 (R3). Events stay on the device — read with the user's own scope only (T-05-11-03).
 */

import type { HorizonLens, InteractionEvent, InteractionKind, Signal } from '@dayflow/core';
import { HORIZON_WINDOWS, STREAM_KEYS, updateAffinity } from '@dayflow/core';
import type { StoredInteractionEvent, TopicVolumeRow } from '@dayflow/store';
import type { DbClient } from '../../store-host/db-client';
import { bindingFor } from '../board/watchBindings';
import type { EngineTickRequest, WireWatchContext } from './protocol';

export type { EngineTickRequest, WireWatchContext } from './protocol';

/** One Watch as the board presents it to the engine (consumed by 05-12 / 05-13). */
export interface EngineCandidate {
  readonly id: string;
  readonly pinned: boolean;
  readonly muted: boolean;
  readonly shelved: boolean;
  readonly snoozedUntil?: number;
  readonly hasDeepLink: boolean;
  /**
   * Board-supplied Horizon in [0,1] for a Watch with no retained day signal (a promoted Hub
   * deviation: a meeting minutes away). Ignored for Weather & day, which reads the store.
   */
  readonly horizon?: number;
  /** Board-supplied newest-update time for a Watch with no desk volume (Novelty / Quietude). */
  readonly lastNewAt?: number;
}

export interface InputsDeps {
  readonly db: Pick<
    DbClient,
    'topicVolume' | 'readInteractions' | 'firstLaunchAt' | 'queryObserved'
  >;
  readonly scope: string;
}

export interface TickRequestOptions {
  readonly boardKey: string;
  readonly now: number;
  readonly tickIntervalMs: number;
  readonly focusLocked: boolean;
  readonly horizonLens: HorizonLens;
  readonly faucetClosedDesks: ReadonlySet<string>;
}

export interface SkyEdges {
  readonly sunriseMs: number | null;
  readonly sunsetMs: number | null;
}

export interface DayHorizon {
  readonly horizon: number;
  readonly actionable: boolean;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** A holiday this close (or already under way) is full Horizon. [ASSUMED] */
export const HOLIDAY_FULL_HORIZON_MS = 6 * HOUR_MS;
/** A holiday this far out no longer registers; linear between the two. [ASSUMED] */
export const HOLIDAY_ZERO_HORIZON_MS = 48 * HOUR_MS;
/** An upcoming sunrise/sunset inside this window lifts the Watch. [ASSUMED] */
export const SKY_EDGE_WINDOW_MS = 60 * MINUTE_MS;
/** Horizon granted by an imminent sunrise/sunset. [ASSUMED] */
export const SKY_EDGE_HORIZON = 0.6;
/** How far back the interaction log feeds Affinity. */
export const AFFINITY_LOOKBACK_MS = 30 * DAY_MS;
/** How far ahead the sky/holiday read reaches. */
const DAY_SIGNAL_LOOKAHEAD_MS = 30 * DAY_MS;
/** A Watch with no learned history neither lifts nor lowers F. */
const NEUTRAL_AFFINITY = 0.5;

const utcDay = (ms: number): number => Math.floor(ms / DAY_MS);

const clampUnit = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** Horizon for one holiday that starts `dt` ms from now (negative = already started). */
const holidayHorizon = (dt: number): number => {
  if (dt <= -DAY_MS) return 0;
  if (dt <= HOLIDAY_FULL_HORIZON_MS) return 1;
  if (dt >= HOLIDAY_ZERO_HORIZON_MS) return 0;
  return (HOLIDAY_ZERO_HORIZON_MS - dt) / (HOLIDAY_ZERO_HORIZON_MS - HOLIDAY_FULL_HORIZON_MS);
};

const edgeImminent = (nowMs: number, edgeMs: number | null): boolean =>
  edgeMs !== null && edgeMs >= nowMs && edgeMs - nowMs <= SKY_EDGE_WINDOW_MS;

/**
 * The Weather & day Watch's Horizon and actionability. Pure. A holiday in progress or within 6 h is
 * 1.0, decaying linearly to 0 at 48 h; an upcoming sunrise or sunset within 60 min is 0.6; the
 * strongest wins. Actionable when a holiday falls on the next UTC day (nager.date dates are UTC
 * anchored) or sunset is within 60 min.
 */
export const weatherDayHorizon = (
  nowMs: number,
  sky: SkyEdges,
  holidays: readonly { readonly atMs: number }[],
): DayHorizon => {
  let horizon = 0;
  let holidayTomorrow = false;
  const tomorrow = utcDay(nowMs) + 1;
  for (const h of holidays) {
    horizon = Math.max(horizon, holidayHorizon(h.atMs - nowMs));
    if (utcDay(h.atMs) === tomorrow) holidayTomorrow = true;
  }
  if (edgeImminent(nowMs, sky.sunriseMs) || edgeImminent(nowMs, sky.sunsetMs)) {
    horizon = Math.max(horizon, SKY_EDGE_HORIZON);
  }
  return { horizon, actionable: holidayTomorrow || edgeImminent(nowMs, sky.sunsetMs) };
};

const parseMs = (iso: string): number | null => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
};

const earliestAtOrAfter = (values: readonly (number | null)[], nowMs: number): number | null => {
  let best: number | null = null;
  for (const v of values) {
    if (v !== null && v >= nowMs && (best === null || v < best)) best = v;
  }
  return best;
};

/** The next sunrise and sunset at or after `now` from `sky.daylight` interval signals. */
const skyEdgesFrom = (signals: readonly Signal[], nowMs: number): SkyEdges => {
  const sunrises: (number | null)[] = [];
  const sunsets: (number | null)[] = [];
  for (const s of signals) {
    if (s.value.kind !== 'interval') continue;
    sunrises.push(parseMs(s.value.startsAt));
    sunsets.push(parseMs(s.value.endsAt));
  }
  return {
    sunriseMs: earliestAtOrAfter(sunrises, nowMs),
    sunsetMs: earliestAtOrAfter(sunsets, nowMs),
  };
};

const holidaysFrom = (signals: readonly Signal[]): readonly { readonly atMs: number }[] => {
  const out: { atMs: number }[] = [];
  for (const s of signals) {
    if (s.value.kind !== 'bool' || !s.value.v) continue;
    const atMs = parseMs(s.observedAt);
    if (atMs !== null) out.push({ atMs });
  }
  return out;
};

const INTERACTION_KINDS: ReadonlySet<string> = new Set<InteractionKind>([
  'dwell',
  'expand',
  'deeplink',
  'save',
  'hero_up',
  'dismiss',
  'snooze',
  'hero_down',
]);

export const isInteractionKind = (kind: string): kind is InteractionKind =>
  INTERACTION_KINDS.has(kind);

/** Stored rows → core events: unknown kinds dropped, ordered by time (then id) for a stable fold. */
const toInteractionEvents = (
  stored: readonly StoredInteractionEvent[],
): readonly InteractionEvent[] => {
  const ordered = stored
    .slice()
    .sort((a, b) => a.atMs - b.atMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: InteractionEvent[] = [];
  for (const e of ordered) {
    const kind = e.kind;
    if (!isInteractionKind(kind)) continue;
    out.push(
      kind === 'dwell'
        ? { widgetId: e.widgetId, kind, atMs: e.atMs, dwellMs: e.dwellMs }
        : { widgetId: e.widgetId, kind, atMs: e.atMs },
    );
  }
  return out;
};

interface DeskVolume {
  readonly hours: readonly (readonly [number, number])[];
  readonly lastIngestedAt: number;
}

/** Group the single per-tick volume read by desk; hours ascending within each desk. */
const volumeByDesk = (rows: readonly TopicVolumeRow[]): ReadonlyMap<string, DeskVolume> => {
  const acc = new Map<string, { hours: [number, number][]; lastIngestedAt: number }>();
  for (const r of rows) {
    const entry = acc.get(r.desk) ?? { hours: [], lastIngestedAt: r.lastIngestedAt };
    entry.hours.push([r.hour, r.n]);
    entry.lastIngestedAt = Math.max(entry.lastIngestedAt, r.lastIngestedAt);
    acc.set(r.desk, entry);
  }
  const out = new Map<string, DeskVolume>();
  for (const [desk, entry] of acc) {
    out.set(desk, {
      hours: entry.hours.slice().sort((a, b) => a[0] - b[0]),
      lastIngestedAt: entry.lastIngestedAt,
    });
  }
  return out;
};

const coldStartDay = (nowMs: number, firstLaunchAt: number | null): number =>
  firstLaunchAt === null ? 0 : Math.max(0, Math.floor((nowMs - firstLaunchAt) / DAY_MS));

const NO_SIGNALS: Promise<{ signals: Signal[] }> = Promise.resolve({ signals: [] });

/** Build one tick's request from the store. One history read per tick, never one per desk. */
export const buildEngineTickRequest = async (
  deps: InputsDeps,
  candidates: readonly EngineCandidate[],
  opts: TickRequestOptions,
): Promise<EngineTickRequest> => {
  const { now } = opts;
  const { historyDays } = HORIZON_WINDOWS[opts.horizonLens];
  const needsDay = candidates.some((c) => bindingFor(c.id).kind === 'weather-day');
  const dayFrom = now - DAY_MS;
  const dayTo = now + DAY_SIGNAL_LOOKAHEAD_MS;

  const [rows, interactions, firstLaunchAt, sky, holidays] = await Promise.all([
    deps.db.topicVolume(STREAM_KEYS.feedStory, now - (historyDays + 1) * DAY_MS),
    deps.db.readInteractions(deps.scope, now - AFFINITY_LOOKBACK_MS),
    deps.db.firstLaunchAt(),
    needsDay ? deps.db.queryObserved(STREAM_KEYS.skyDaylight, dayFrom, dayTo) : NO_SIGNALS,
    needsDay ? deps.db.queryObserved(STREAM_KEYS.calendarHoliday, dayFrom, dayTo) : NO_SIGNALS,
  ]);

  const volume = volumeByDesk(rows);
  const affinity = updateAffinity(new Map(), toInteractionEvents(interactions), now);
  const day = needsDay
    ? weatherDayHorizon(now, skyEdgesFrom(sky.signals, now), holidaysFrom(holidays.signals))
    : { horizon: 0, actionable: false };

  const watches = candidates.map((c): WireWatchContext => {
    const binding = bindingFor(c.id);
    const desk = binding.kind === 'desk' ? binding.desk : null;
    const deskVolume = desk === null ? undefined : volume.get(desk);
    const isDay = binding.kind === 'weather-day';
    return {
      widgetId: c.id,
      kind: binding.kind,
      hourlyCounts: deskVolume?.hours ?? [],
      lastNewIngestedAt: deskVolume?.lastIngestedAt ?? c.lastNewAt ?? null,
      hasDeepLink: c.hasDeepLink,
      actionable: isDay ? day.actionable : false,
      horizon: isDay ? day.horizon : clampUnit(c.horizon ?? 0),
      affinity: affinity.get(c.id) ?? NEUTRAL_AFFINITY,
      pinned: c.pinned,
      muted: c.muted,
      shelved: c.shelved,
      faucetClosed: desk !== null && opts.faucetClosedDesks.has(desk),
      desk: binding.desk,
      ...(c.snoozedUntil !== undefined ? { snoozedUntil: c.snoozedUntil } : {}),
      ...(binding.templateRank !== undefined ? { templateRank: binding.templateRank } : {}),
    };
  });

  return {
    boardKey: opts.boardKey,
    now,
    day: coldStartDay(now, firstLaunchAt),
    tickIntervalMs: opts.tickIntervalMs,
    focusLocked: opts.focusLocked,
    watches,
  };
};
