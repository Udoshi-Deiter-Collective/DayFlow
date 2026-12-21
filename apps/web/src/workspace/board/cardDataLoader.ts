/**
 * Retained store data → `WatchCardData` for one Watch (05-19 grid tiles, reused by the 05-21
 * spread). The binding to forms is `cardBinding.ts`; this module only reads.
 *
 * Reads per Watch are fixed (T-05-19-02): a desk makes ONE `topicVolume` and ONE `publisherMix`
 * call over the active Time-Horizon Lens span, the same span the engine scores (`inputs.ts`);
 * Weather & day makes one `queryObserved` per day stream; a sample makes none. `now` is injected.
 */

import type { HorizonLens, Signal } from '@dayflow/core';
import { HORIZON_WINDOWS, STREAM_KEYS } from '@dayflow/core';
import type { TopicVolumeRow } from '@dayflow/store';
import type { DbClient } from '../../store-host/db-client';
import type { WatchCardData, WeatherDayCardData } from './cardBinding';
import { bindingFor } from './watchBindings';

export type CardReads = Pick<DbClient, 'topicVolume' | 'publisherMix' | 'queryObserved'>;

export interface CardDataOptions {
  readonly now: number;
  readonly lens: HorizonLens;
}

export const SAMPLE_NOTE = 'Sample watch: add a source to make it yours';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const HOURS_PER_DAY = 24;
/** How far ahead holidays are read (the binding shows the next 30 days). */
const HOLIDAY_LOOKAHEAD_MS = 31 * DAY_MS;
/** How far back a "current" weather reading may be to still count. */
const WEATHER_LOOKBACK_MS = 12 * HOUR_MS;

/** Prior 24 h blocks (1..historyDays before the current one) that carry any story. */
const observedDays = (
  rows: readonly TopicVolumeRow[],
  now: number,
  historyDays: number,
): number => {
  const nowHour = Math.floor(now / HOUR_MS);
  const days = new Set<number>();
  for (const r of rows) {
    const d = Math.floor((nowHour - r.hour) / HOURS_PER_DAY);
    if (d >= 1 && d <= historyDays && r.n > 0) days.add(d);
  }
  return days.size;
};

const loadDesk = async (
  db: CardReads,
  desk: string,
  label: string,
  opts: CardDataOptions,
): Promise<WatchCardData> => {
  const { windowHours, historyDays } = HORIZON_WINDOWS[opts.lens];
  const fromMs = opts.now - (historyDays + 1) * DAY_MS;
  const [rows, publishers] = await Promise.all([
    db.topicVolume(STREAM_KEYS.feedStory, fromMs),
    db.publisherMix(STREAM_KEYS.feedStory, desk, fromMs),
  ]);
  const hourly = rows.filter((r) => r.desk === desk);
  return {
    kind: 'desk',
    desk,
    label,
    nowMs: opts.now,
    hourly,
    publishers,
    windowHours,
    historyDays: observedDays(hourly, opts.now, historyDays),
  };
};

const parseMs = (iso: string): number | null => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
};

/**
 * Today's daylight window: the one containing `now`; otherwise whichever edge is nearer, the last
 * sunset (evening: no daylight left) or the next sunrise (before dawn: the coming day).
 */
const daylightFor = (
  signals: readonly Signal[],
  now: number,
): { sunriseMs: number | null; sunsetMs: number | null } => {
  let past: { rise: number; set: number } | null = null;
  let next: { rise: number; set: number } | null = null;
  for (const s of signals) {
    if (s.value.kind !== 'interval') continue;
    const rise = parseMs(s.value.startsAt);
    const set = parseMs(s.value.endsAt);
    if (rise === null || set === null || set <= rise) continue;
    if (rise <= now && now <= set) return { sunriseMs: rise, sunsetMs: set };
    if (set < now && (past === null || set > past.set)) past = { rise, set };
    if (rise > now && (next === null || rise < next.rise)) next = { rise, set };
  }
  const pick =
    past !== null && next !== null
      ? now - past.set <= next.rise - now
        ? past
        : next
      : (past ?? next);
  return pick === null
    ? { sunriseMs: null, sunsetMs: null }
    : { sunriseMs: pick.rise, sunsetMs: pick.set };
};

/** The newest signal observed at or before `now` that passes `keep`. */
const latest = (
  signals: readonly Signal[],
  now: number,
  keep: (s: Signal) => boolean = () => true,
): Signal | null => {
  let best: { s: Signal; at: number } | null = null;
  for (const s of signals) {
    const at = parseMs(s.observedAt);
    if (at === null || at > now || !keep(s)) continue;
    if (best === null || at > best.at) best = { s, at };
  }
  return best?.s ?? null;
};

const moonFraction = (signals: readonly Signal[], now: number): number | null => {
  const raw = latest(signals, now)?.dimensions['fraction'];
  const fraction = raw === undefined ? Number.NaN : Number(raw);
  return Number.isFinite(fraction) && fraction >= 0 && fraction <= 1 ? fraction : null;
};

const holidaysFrom = (signals: readonly Signal[]): WeatherDayCardData['holidays'] => {
  const out: { name: string; atMs: number }[] = [];
  for (const s of signals) {
    if (s.value.kind !== 'bool' || !s.value.v) continue;
    const atMs = parseMs(s.observedAt);
    const name = s.dimensions['name'];
    if (atMs !== null && name !== undefined && name !== '') out.push({ name, atMs });
  }
  return out;
};

const isCurrent = (s: Signal): boolean => s.dimensions['kind'] === 'current';

const capitalize = (text: string): string =>
  text === '' ? text : `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const loadWeatherDay = async (db: CardReads, now: number): Promise<WatchCardData> => {
  const dayFrom = now - DAY_MS;
  const [sky, moon, holidays, code, temperature] = await Promise.all([
    db.queryObserved(STREAM_KEYS.skyDaylight, dayFrom, now + DAY_MS),
    db.queryObserved(STREAM_KEYS.skyMoonPhase, dayFrom, now),
    db.queryObserved(STREAM_KEYS.calendarHoliday, dayFrom, now + HOLIDAY_LOOKAHEAD_MS),
    db.queryObserved(STREAM_KEYS.weatherCode, now - WEATHER_LOOKBACK_MS, now),
    db.queryObserved(STREAM_KEYS.weatherTemperature, now - WEATHER_LOOKBACK_MS, now),
  ]);
  const codeValue = latest(code.signals, now, isCurrent)?.value;
  const tempValue = latest(temperature.signals, now, isCurrent)?.value;
  return {
    kind: 'weather-day',
    nowMs: now,
    ...daylightFor(sky.signals, now),
    moonPhaseFraction: moonFraction(moon.signals, now),
    holidays: holidaysFrom(holidays.signals),
    conditions:
      codeValue?.kind === 'enum' && codeValue.v !== 'unknown' ? capitalize(codeValue.v) : null,
    temperatureC: tempValue?.kind === 'scalar' && Number.isFinite(tempValue.n) ? tempValue.n : null,
  };
};

/** One Watch's card data from the store. Samples (and Hub signals) read nothing. */
export const loadCardData = async (
  db: CardReads,
  watch: { readonly id: string; readonly name: string },
  opts: CardDataOptions,
): Promise<WatchCardData> => {
  const binding = bindingFor(watch.id);
  if (binding.kind === 'desk' && binding.desk !== null) {
    return loadDesk(db, binding.desk, watch.name, opts);
  }
  if (binding.kind === 'weather-day') return loadWeatherDay(db, opts.now);
  return { kind: 'sample', label: watch.name, note: SAMPLE_NOTE };
};

/** Card-data cache bound (T-05-19-02). */
export const CARD_CACHE_CAP = 64;

export interface CardDataCache<T> {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  delete(key: string): void;
  size(): number;
}

/** A small LRU (Map insertion order) so a long session never grows the card cache unbounded. */
export const createCardDataCache = <T>(cap: number = CARD_CACHE_CAP): CardDataCache<T> => {
  const map = new Map<string, T>();
  return {
    get: (key) => {
      if (!map.has(key)) return undefined;
      const value = map.get(key) as T;
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set: (key, value) => {
      map.delete(key);
      map.set(key, value);
      while (map.size > cap) {
        const oldest = map.keys().next();
        if (oldest.done === true) break;
        map.delete(oldest.value);
      }
    },
    delete: (key) => {
      map.delete(key);
    },
    size: () => map.size,
  };
};
