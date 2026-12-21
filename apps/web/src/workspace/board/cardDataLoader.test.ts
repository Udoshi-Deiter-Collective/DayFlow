import type { Signal } from '@dayflow/core';
import { HORIZON_WINDOWS, STREAM_KEYS } from '@dayflow/core';
import type { PublisherMixRow, TopicVolumeRow } from '@dayflow/store';
import { describe, expect, it, vi } from 'vitest';
import {
  CARD_CACHE_CAP,
  type CardReads,
  createCardDataCache,
  loadCardData,
  SAMPLE_NOTE,
} from './cardDataLoader';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = 1_781_524_800_000;
const NOW_HOUR = Math.floor(NOW / HOUR);

const signal = (
  streamKey: string,
  observedAt: number,
  value: Signal['value'],
  dimensions: Record<string, string> = {},
): Signal => ({
  id: `${streamKey}-${observedAt}`,
  sourceId: 'src',
  streamKey,
  observedAt: new Date(observedAt).toISOString(),
  ingestedAt: new Date(observedAt).toISOString(),
  value,
  unit: null,
  dimensions,
  provenance: { connector: 'test', connectorVersion: '1', fetchedVia: 'device' },
  confidence: 1,
  ttlSeconds: null,
  schemaVersion: 1,
});

interface FakeDb extends CardReads {
  readonly topicVolume: ReturnType<typeof vi.fn<CardReads['topicVolume']>>;
  readonly publisherMix: ReturnType<typeof vi.fn<CardReads['publisherMix']>>;
  readonly queryObserved: ReturnType<typeof vi.fn<CardReads['queryObserved']>>;
}

const fakeDb = (
  rows: readonly TopicVolumeRow[] = [],
  publishers: readonly PublisherMixRow[] = [],
  observed: Readonly<Record<string, readonly Signal[]>> = {},
): FakeDb => ({
  topicVolume: vi.fn<CardReads['topicVolume']>(async () => rows),
  publisherMix: vi.fn<CardReads['publisherMix']>(async () => publishers),
  queryObserved: vi.fn<CardReads['queryObserved']>(async (key) => ({
    signals: [...(observed[key] ?? [])],
  })),
});

const row = (desk: string, hour: number, n: number): TopicVolumeRow => ({
  desk,
  hour,
  n,
  lastIngestedAt: hour * HOUR,
});

describe('loadCardData: desk Watches', () => {
  it('makes ONE topicVolume and ONE publisherMix call and returns the desk data', async () => {
    const rows = [
      row('local', NOW_HOUR, 3),
      row('local', NOW_HOUR - 30, 2),
      row('world', NOW_HOUR, 9),
    ];
    const pubs = [{ publisher: 'Gazette', n: 4 }];
    const db = fakeDb(rows, pubs);
    const data = await loadCardData(
      db,
      { id: 'local', name: 'Around town' },
      { now: NOW, lens: 'intraday' },
    );

    expect(db.topicVolume).toHaveBeenCalledTimes(1);
    expect(db.publisherMix).toHaveBeenCalledTimes(1);
    expect(db.queryObserved).not.toHaveBeenCalled();
    const from = NOW - (HORIZON_WINDOWS.intraday.historyDays + 1) * DAY;
    expect(db.topicVolume).toHaveBeenCalledWith(STREAM_KEYS.feedStory, from);
    expect(db.publisherMix).toHaveBeenCalledWith(STREAM_KEYS.feedStory, 'local', from);

    expect(data).toEqual({
      kind: 'desk',
      desk: 'local',
      label: 'Around town',
      nowMs: NOW,
      hourly: [rows[0], rows[1]],
      publishers: pubs,
      windowHours: HORIZON_WINDOWS.intraday.windowHours,
      historyDays: 1,
    });
  });

  it('uses the active Time-Horizon Lens window and history span', async () => {
    const db = fakeDb();
    const data = await loadCardData(
      db,
      { id: 'world', name: 'World' },
      { now: NOW, lens: 'long_horizon' },
    );
    expect(data.kind === 'desk' && data.windowHours).toBe(HORIZON_WINDOWS.long_horizon.windowHours);
    expect(db.topicVolume).toHaveBeenCalledWith(
      STREAM_KEYS.feedStory,
      NOW - (HORIZON_WINDOWS.long_horizon.historyDays + 1) * DAY,
    );
  });

  it('counts the prior days that carry stories, capped at the lens history', async () => {
    const rows = [1, 2, 3, 5, 40].map((d) => row('tech', NOW_HOUR - d * 24, 1));
    const data = await loadCardData(
      fakeDb(rows),
      { id: 'tech', name: 'Tech' },
      { now: NOW, lens: 'intraday' },
    );
    // Day 40 is outside the 7-day intraday history.
    expect(data.kind === 'desk' && data.historyDays).toBe(4);
  });

  it('reads the NASA desk for Space & science', async () => {
    const db = fakeDb();
    const data = await loadCardData(db, { id: '4', name: 'Space' }, { now: NOW, lens: 'intraday' });
    expect(data.kind === 'desk' && data.desk).toBe('space');
  });
});

describe('loadCardData: Weather & day', () => {
  const today = Math.floor(NOW / DAY) * DAY;
  const sky = [
    signal(STREAM_KEYS.skyDaylight, today - DAY, {
      kind: 'interval',
      startsAt: new Date(today - DAY + 6 * HOUR).toISOString(),
      endsAt: new Date(today - DAY + 19 * HOUR).toISOString(),
    }),
    signal(STREAM_KEYS.skyDaylight, today, {
      kind: 'interval',
      startsAt: new Date(today + 6 * HOUR).toISOString(),
      endsAt: new Date(today + 19 * HOUR).toISOString(),
    }),
  ];
  const observed = {
    [STREAM_KEYS.skyDaylight]: sky,
    [STREAM_KEYS.skyMoonPhase]: [
      signal(
        STREAM_KEYS.skyMoonPhase,
        today,
        { kind: 'enum', v: 'full', domain: ['full'] },
        { fraction: '0.5100' },
      ),
    ],
    [STREAM_KEYS.calendarHoliday]: [
      signal(
        STREAM_KEYS.calendarHoliday,
        today + 3 * DAY,
        { kind: 'bool', v: true },
        { name: 'Fest' },
      ),
      signal(
        STREAM_KEYS.calendarHoliday,
        today + 4 * DAY,
        { kind: 'bool', v: false },
        { name: 'No' },
      ),
    ],
    [STREAM_KEYS.weatherCode]: [
      signal(
        STREAM_KEYS.weatherCode,
        NOW - HOUR,
        { kind: 'enum', v: 'rain', domain: ['rain'] },
        {
          kind: 'current',
        },
      ),
    ],
    [STREAM_KEYS.weatherTemperature]: [
      signal(
        STREAM_KEYS.weatherTemperature,
        NOW - 2 * HOUR,
        { kind: 'scalar', n: 11 },
        {
          kind: 'current',
        },
      ),
      signal(
        STREAM_KEYS.weatherTemperature,
        NOW - HOUR,
        { kind: 'scalar', n: 12.4 },
        {
          kind: 'current',
        },
      ),
      signal(
        STREAM_KEYS.weatherTemperature,
        NOW + HOUR,
        { kind: 'scalar', n: 30 },
        {
          kind: 'hourly',
        },
      ),
    ],
  };

  it('reads sky, moon, holiday and weather signals into WeatherDayCardData', async () => {
    const db = fakeDb([], [], observed);
    const now = today + 12 * HOUR;
    const data = await loadCardData(
      db,
      { id: 'weather', name: 'Weather & day' },
      { now, lens: 'intraday' },
    );
    expect(db.topicVolume).not.toHaveBeenCalled();
    expect(db.publisherMix).not.toHaveBeenCalled();
    expect(data).toEqual({
      kind: 'weather-day',
      nowMs: now,
      sunriseMs: today + 6 * HOUR,
      sunsetMs: today + 19 * HOUR,
      moonPhaseFraction: 0.51,
      holidays: [{ name: 'Fest', atMs: today + 3 * DAY }],
      conditions: 'Rain',
      temperatureC: 12.4,
    });
  });

  it('after sunset keeps today (no daylight left) and before dawn takes the coming day', async () => {
    const evening = await loadCardData(
      fakeDb([], [], observed),
      { id: 'weather', name: 'Weather & day' },
      { now: today + 21 * HOUR, lens: 'intraday' },
    );
    expect(evening.kind === 'weather-day' && evening.sunsetMs).toBe(today + 19 * HOUR);
    const dawn = await loadCardData(
      fakeDb([], [], observed),
      { id: 'weather', name: 'Weather & day' },
      { now: today + 3 * HOUR, lens: 'intraday' },
    );
    expect(dawn.kind === 'weather-day' && dawn.sunriseMs).toBe(today + 6 * HOUR);
  });

  it('degrades to nulls when the store has no day signals', async () => {
    const data = await loadCardData(
      fakeDb(),
      { id: 'weather', name: 'Weather & day' },
      { now: NOW, lens: 'intraday' },
    );
    expect(data).toEqual({
      kind: 'weather-day',
      nowMs: NOW,
      sunriseMs: null,
      sunsetMs: null,
      moonPhaseFraction: null,
      holidays: [],
      conditions: null,
      temperatureC: null,
    });
  });
});

describe('loadCardData: samples', () => {
  it('returns an honest sample without touching the store', async () => {
    const db = fakeDb();
    const data = await loadCardData(
      db,
      { id: 'custom-1', name: 'Birding' },
      { now: NOW, lens: 'intraday' },
    );
    expect(data).toEqual({ kind: 'sample', label: 'Birding', note: SAMPLE_NOTE });
    expect(SAMPLE_NOTE).toBe('Sample watch: add a source to make it yours');
    expect(db.topicVolume).not.toHaveBeenCalled();
    expect(db.queryObserved).not.toHaveBeenCalled();
  });
});

describe('createCardDataCache (T-05-19-02)', () => {
  it(`holds at most ${CARD_CACHE_CAP} entries, evicting the oldest`, () => {
    const cache = createCardDataCache<number>();
    for (let i = 0; i < CARD_CACHE_CAP + 5; i += 1) cache.set(`k${i}`, i);
    expect(cache.size()).toBe(CARD_CACHE_CAP);
    expect(cache.get('k0')).toBeUndefined();
    expect(cache.get('k4')).toBeUndefined();
    expect(cache.get('k5')).toBe(5);
    expect(cache.get(`k${CARD_CACHE_CAP + 4}`)).toBe(CARD_CACHE_CAP + 4);
  });

  it('refreshes recency on read so a hot entry survives', () => {
    const cache = createCardDataCache<string>(2);
    cache.set('a', 'A');
    cache.set('b', 'B');
    expect(cache.get('a')).toBe('A');
    cache.set('c', 'C');
    expect(cache.get('a')).toBe('A');
    expect(cache.get('b')).toBeUndefined();
  });

  it('deletes an entry on request (a failed load is retried next time)', () => {
    const cache = createCardDataCache<string>();
    cache.set('a', 'A');
    cache.delete('a');
    expect(cache.get('a')).toBeUndefined();
    expect(cache.size()).toBe(0);
  });
});
