import type { Signal } from '@dayflow/core';
import { HORIZON_WINDOWS, STREAM_KEYS } from '@dayflow/core';
import type { StoredInteractionEvent, TopicVolumeRow } from '@dayflow/store';
import { describe, expect, it } from 'vitest';
import {
  buildEngineTickRequest,
  type EngineCandidate,
  type InputsDeps,
  type WireWatchContext,
  weatherDayHorizon,
} from './inputs';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const MIN = 60_000;
/** 2026-12-24T20:00:00Z — a fixed, injected "now". */
const NOW = Date.UTC(2026, 11, 24, 20, 0, 0);
const NOW_HOUR = Math.floor(NOW / HOUR);

interface Calls {
  topicVolume: { streamKey: string; fromMs: number }[];
  readInteractions: { scope: string; sinceMs: number }[];
  queryObserved: { streamKey: string; fromMs: number; toMs: number }[];
}

const signal = (streamKey: string, observedAtMs: number, value: Signal['value']): Signal => ({
  id: `${streamKey}-${observedAtMs}`,
  sourceId: 'src',
  streamKey,
  observedAt: new Date(observedAtMs).toISOString(),
  ingestedAt: new Date(observedAtMs).toISOString(),
  value,
  unit: null,
  dimensions: {},
  provenance: { connector: 'test', connectorVersion: '1', fetchedVia: 'device' },
  confidence: 1,
  ttlSeconds: null,
  schemaVersion: 1,
});

const fakeDb = (
  data: {
    rows?: readonly TopicVolumeRow[];
    interactions?: readonly StoredInteractionEvent[];
    firstLaunch?: number | null;
    observed?: Readonly<Record<string, readonly Signal[]>>;
  } = {},
): { deps: InputsDeps; calls: Calls } => {
  const calls: Calls = { topicVolume: [], readInteractions: [], queryObserved: [] };
  const deps: InputsDeps = {
    scope: 'user-1',
    db: {
      topicVolume: async (streamKey, fromMs) => {
        calls.topicVolume.push({ streamKey, fromMs });
        return data.rows ?? [];
      },
      readInteractions: async (scope, sinceMs) => {
        calls.readInteractions.push({ scope, sinceMs });
        return data.interactions ?? [];
      },
      firstLaunchAt: async () => (data.firstLaunch === undefined ? null : data.firstLaunch),
      queryObserved: async (streamKey, fromMs, toMs) => {
        calls.queryObserved.push({ streamKey, fromMs, toMs });
        return { signals: [...(data.observed?.[streamKey] ?? [])] };
      },
    },
  };
  return { deps, calls };
};

const candidate = (id: string, extra: Partial<EngineCandidate> = {}): EngineCandidate => ({
  id,
  pinned: false,
  muted: false,
  shelved: false,
  hasDeepLink: true,
  ...extra,
});

const OPTS = {
  boardKey: 'home',
  now: NOW,
  tickIntervalMs: 30_000,
  focusLocked: false,
  horizonLens: 'baseline_30d' as const,
  faucetClosedDesks: new Set<string>(),
};

const byId = (watches: readonly WireWatchContext[], id: string): WireWatchContext => {
  const w = watches.find((x) => x.widgetId === id);
  if (w === undefined) throw new Error(`missing watch ${id}`);
  return w;
};

const interaction = (widgetId: string, kind: string, atMs: number): StoredInteractionEvent => ({
  id: `${widgetId}-${kind}-${atMs}`,
  widgetId,
  kind,
  atMs,
  dwellMs: 0,
  scope: 'user-1',
});

describe('weatherDayHorizon', () => {
  const noSky = { sunriseMs: null, sunsetMs: null };

  it('is 1.0 when a holiday starts within the next 6 h, and actionable when it is tomorrow', () => {
    const holiday = Date.UTC(2026, 11, 25); // 4 h after NOW
    expect(weatherDayHorizon(NOW, noSky, [{ atMs: holiday }])).toEqual({
      horizon: 1,
      actionable: true,
    });
  });

  it('decays linearly from 1 at 6 h to 0 at 48 h for a holiday', () => {
    expect(weatherDayHorizon(NOW, noSky, [{ atMs: NOW + 27 * HOUR }]).horizon).toBeCloseTo(0.5, 10);
    expect(weatherDayHorizon(NOW, noSky, [{ atMs: NOW + 6 * HOUR }]).horizon).toBe(1);
    expect(weatherDayHorizon(NOW, noSky, [{ atMs: NOW + 48 * HOUR }]).horizon).toBe(0);
    expect(weatherDayHorizon(NOW, noSky, [{ atMs: NOW + 72 * HOUR }]).horizon).toBe(0);
  });

  it('holds 1.0 through a holiday in progress and drops to 0 once it has passed', () => {
    expect(weatherDayHorizon(NOW, noSky, [{ atMs: NOW - 10 * HOUR }]).horizon).toBe(1);
    expect(weatherDayHorizon(NOW, noSky, [{ atMs: NOW - DAY }]).horizon).toBe(0);
  });

  it('takes the strongest of several holidays', () => {
    const h = weatherDayHorizon(NOW, noSky, [{ atMs: NOW + 72 * HOUR }, { atMs: NOW + 2 * HOUR }]);
    expect(h.horizon).toBe(1);
  });

  it('is 0.6 when sunrise or sunset is within 60 min', () => {
    expect(weatherDayHorizon(NOW, { sunriseMs: NOW + 30 * MIN, sunsetMs: null }, [])).toEqual({
      horizon: 0.6,
      actionable: false,
    });
    expect(weatherDayHorizon(NOW, { sunriseMs: null, sunsetMs: NOW + 60 * MIN }, [])).toEqual({
      horizon: 0.6,
      actionable: true,
    });
  });

  it('ignores a sunset more than 60 min away or already past', () => {
    expect(weatherDayHorizon(NOW, { sunriseMs: null, sunsetMs: NOW + 61 * MIN }, [])).toEqual({
      horizon: 0,
      actionable: false,
    });
    expect(weatherDayHorizon(NOW, { sunriseMs: NOW - MIN, sunsetMs: NOW - MIN }, [])).toEqual({
      horizon: 0,
      actionable: false,
    });
  });

  it('is not actionable for a holiday two days out', () => {
    expect(weatherDayHorizon(NOW, noSky, [{ atMs: Date.UTC(2026, 11, 26) }]).actionable).toBe(
      false,
    );
  });
});

describe('buildEngineTickRequest', () => {
  it('splits hourly rows by desk and takes the newest ingest time per desk', async () => {
    const rows: TopicVolumeRow[] = [
      { desk: 'local', hour: NOW_HOUR - 2, n: 3, lastIngestedAt: NOW - 2 * HOUR },
      { desk: 'local', hour: NOW_HOUR - 1, n: 5, lastIngestedAt: NOW - HOUR },
      { desk: 'tech', hour: NOW_HOUR - 30, n: 7, lastIngestedAt: NOW - 29 * HOUR },
      { desk: 'world', hour: NOW_HOUR, n: 1, lastIngestedAt: NOW - 5 * MIN },
      { desk: 'world', hour: NOW_HOUR - 24, n: 4, lastIngestedAt: NOW - 20 * HOUR },
    ];
    const { deps } = fakeDb({ rows });
    const req = await buildEngineTickRequest(
      deps,
      [candidate('local'), candidate('world'), candidate('tech')],
      OPTS,
    );

    expect(byId(req.watches, 'local').hourlyCounts).toEqual([
      [NOW_HOUR - 2, 3],
      [NOW_HOUR - 1, 5],
    ]);
    expect(byId(req.watches, 'local').lastNewIngestedAt).toBe(NOW - HOUR);
    expect(byId(req.watches, 'world').hourlyCounts).toEqual([
      [NOW_HOUR - 24, 4],
      [NOW_HOUR, 1],
    ]);
    expect(byId(req.watches, 'world').lastNewIngestedAt).toBe(NOW - 5 * MIN);
    expect(byId(req.watches, 'tech').hourlyCounts).toEqual([[NOW_HOUR - 30, 7]]);
    for (const w of req.watches) {
      expect(w.kind).toBe('desk');
      expect(w.horizon).toBe(0);
      expect(w.actionable).toBe(false);
    }
  });

  it('carries the request envelope fields straight through', async () => {
    const { deps } = fakeDb();
    const req = await buildEngineTickRequest(deps, [], { ...OPTS, focusLocked: true });
    expect(req).toEqual({
      boardKey: 'home',
      now: NOW,
      day: 0,
      tickIntervalMs: 30_000,
      focusLocked: true,
      watches: [],
    });
  });

  it('fetches history once per tick from now − (historyDays + 1) days of the active lens', async () => {
    const { deps, calls } = fakeDb();
    await buildEngineTickRequest(
      deps,
      [candidate('local'), candidate('world'), candidate('tech'), candidate('4')],
      { ...OPTS, horizonLens: 'long_horizon' },
    );
    expect(calls.topicVolume).toEqual([
      {
        streamKey: STREAM_KEYS.feedStory,
        fromMs: NOW - (HORIZON_WINDOWS.long_horizon.historyDays + 1) * DAY,
      },
    ]);
  });

  it('gives a desk with no rows an empty history and no last-new time', async () => {
    const { deps } = fakeDb();
    const req = await buildEngineTickRequest(deps, [candidate('culture')], OPTS);
    expect(byId(req.watches, 'culture').hourlyCounts).toEqual([]);
    expect(byId(req.watches, 'culture').lastNewIngestedAt).toBeNull();
  });

  it('marks a desk faucet closed from the closed-desk set', async () => {
    const { deps } = fakeDb();
    const req = await buildEngineTickRequest(deps, [candidate('local'), candidate('world')], {
      ...OPTS,
      faucetClosedDesks: new Set(['world']),
    });
    expect(byId(req.watches, 'world').faucetClosed).toBe(true);
    expect(byId(req.watches, 'local').faucetClosed).toBe(false);
  });

  it('carries each Watch desk from its binding so the core can apply desk:<desk> faucets', async () => {
    const { deps } = fakeDb();
    const req = await buildEngineTickRequest(
      deps,
      [
        candidate('world'),
        candidate('4'),
        candidate('weather'),
        candidate('solana'),
        candidate('x'),
      ],
      OPTS,
    );
    expect(byId(req.watches, 'world').desk).toBe('world');
    expect(byId(req.watches, '4').desk).toBe('space');
    expect(byId(req.watches, 'weather').desk).toBeNull();
    expect(byId(req.watches, 'solana').desk).toBe('solana');
    expect(byId(req.watches, 'x').desk).toBeNull();
  });

  it('builds a sample Watch with no history, zero horizon and kind sample', async () => {
    const rows: TopicVolumeRow[] = [
      { desk: 'local', hour: NOW_HOUR, n: 3, lastIngestedAt: NOW - MIN },
    ];
    const { deps } = fakeDb({ rows });
    const req = await buildEngineTickRequest(
      deps,
      [candidate('custom-y'), candidate('custom-x')],
      OPTS,
    );
    for (const id of ['custom-y', 'custom-x']) {
      const w = byId(req.watches, id);
      expect(w.kind).toBe('sample');
      expect(w.hourlyCounts).toEqual([]);
      expect(w.horizon).toBe(0);
      expect(w.lastNewIngestedAt).toBeNull();
      expect(w.faucetClosed).toBe(false);
    }
  });

  it('reads sky and holiday signals for the Weather & day Watch', async () => {
    const sunset = NOW + 20 * MIN;
    const { deps, calls } = fakeDb({
      observed: {
        [STREAM_KEYS.skyDaylight]: [
          signal(STREAM_KEYS.skyDaylight, Date.UTC(2026, 11, 24), {
            kind: 'interval',
            startsAt: new Date(NOW - 9 * HOUR).toISOString(),
            endsAt: new Date(sunset).toISOString(),
          }),
          signal(STREAM_KEYS.skyDaylight, Date.UTC(2026, 11, 25), {
            kind: 'interval',
            startsAt: new Date(NOW + 15 * HOUR).toISOString(),
            endsAt: new Date(NOW + 24 * HOUR).toISOString(),
          }),
          signal(STREAM_KEYS.skyDaylight, Date.UTC(2026, 11, 26), { kind: 'bool', v: true }),
        ],
        [STREAM_KEYS.calendarHoliday]: [
          signal(STREAM_KEYS.calendarHoliday, NOW + 30 * HOUR, { kind: 'bool', v: true }),
          signal(STREAM_KEYS.calendarHoliday, NOW + 2 * HOUR, { kind: 'bool', v: false }),
        ],
      },
    });
    const req = await buildEngineTickRequest(deps, [candidate('weather')], OPTS);
    const w = byId(req.watches, 'weather');
    expect(w.kind).toBe('weather-day');
    expect(w.hourlyCounts).toEqual([]);
    expect(w.lastNewIngestedAt).toBeNull();
    // Sunset in 20 min (0.6) beats the holiday 30 h out ((48 − 30) / 42 ≈ 0.43).
    expect(w.horizon).toBeCloseTo(0.6, 10);
    expect(w.actionable).toBe(true);
    expect(calls.queryObserved).toEqual([
      { streamKey: STREAM_KEYS.skyDaylight, fromMs: NOW - DAY, toMs: NOW + 30 * DAY },
      { streamKey: STREAM_KEYS.calendarHoliday, fromMs: NOW - DAY, toMs: NOW + 30 * DAY },
    ]);
  });

  it('skips the sky/holiday reads when no Weather & day Watch is on the board', async () => {
    const { deps, calls } = fakeDb();
    await buildEngineTickRequest(deps, [candidate('local')], OPTS);
    expect(calls.queryObserved).toEqual([]);
  });

  it('learns affinity from interaction events and leaves the rest neutral', async () => {
    const { deps, calls } = fakeDb({
      interactions: [
        interaction('world', 'expand', NOW - 3 * HOUR),
        interaction('world', 'expand', NOW - 2 * HOUR),
        interaction('world', 'expand', NOW - HOUR),
        interaction('local', 'not-a-kind', NOW - HOUR),
      ],
    });
    const req = await buildEngineTickRequest(deps, [candidate('world'), candidate('local')], OPTS);
    expect(byId(req.watches, 'world').affinity).toBeGreaterThan(0.5);
    expect(byId(req.watches, 'local').affinity).toBe(0.5);
    expect(calls.readInteractions).toEqual([{ scope: 'user-1', sinceMs: NOW - 30 * DAY }]);
  });

  it('applies a long dwell as a positive signal and a dismiss as a negative one', async () => {
    const { deps } = fakeDb({
      interactions: [
        { ...interaction('local', 'dwell', NOW - HOUR), dwellMs: 5_000 },
        interaction('tech', 'dismiss', NOW - HOUR),
      ],
    });
    const req = await buildEngineTickRequest(deps, [candidate('local'), candidate('tech')], OPTS);
    expect(byId(req.watches, 'local').affinity).toBeGreaterThan(0.5);
    expect(byId(req.watches, 'tech').affinity).toBeLessThan(0.5);
  });

  it('gives every Watch the neutral 0.5 with no events', async () => {
    const { deps } = fakeDb();
    const req = await buildEngineTickRequest(
      deps,
      [candidate('local'), candidate('weather'), candidate('0')],
      OPTS,
    );
    expect(req.watches.map((w) => w.affinity)).toEqual([0.5, 0.5, 0.5]);
  });

  it('computes the cold-start day from the first launch', async () => {
    const first = NOW - 9 * DAY - 5 * HOUR;
    const { deps } = fakeDb({ firstLaunch: first });
    const req = await buildEngineTickRequest(deps, [], OPTS);
    expect(req.day).toBe(9);

    const fresh = fakeDb({ firstLaunch: NOW - HOUR });
    expect((await buildEngineTickRequest(fresh.deps, [], OPTS)).day).toBe(0);
  });

  it('only includes snoozedUntil and templateRank when defined', async () => {
    const { deps } = fakeDb();
    const req = await buildEngineTickRequest(
      deps,
      [candidate('local', { snoozedUntil: NOW + HOUR, pinned: true }), candidate('custom-y')],
      OPTS,
    );
    const local = byId(req.watches, 'local');
    expect(local.snoozedUntil).toBe(NOW + HOUR);
    expect(local.templateRank).toBe(0);
    expect(local.pinned).toBe(true);
    const custom = byId(req.watches, 'custom-y');
    expect('snoozedUntil' in custom).toBe(false);
    expect('templateRank' in custom).toBe(false);
  });

  it('preserves candidate order and flags', async () => {
    const { deps } = fakeDb();
    const req = await buildEngineTickRequest(
      deps,
      [
        candidate('tech', { muted: true, hasDeepLink: false }),
        candidate('local', { shelved: true }),
      ],
      OPTS,
    );
    expect(req.watches.map((w) => w.widgetId)).toEqual(['tech', 'local']);
    expect(byId(req.watches, 'tech').muted).toBe(true);
    expect(byId(req.watches, 'tech').hasDeepLink).toBe(false);
    expect(byId(req.watches, 'local').shelved).toBe(true);
  });

  it('carries a board-supplied Horizon and newest-update time for Hub signals, clamped', async () => {
    const { deps } = fakeDb();
    const req = await buildEngineTickRequest(
      deps,
      [
        candidate('hub-meeting-up-next', { horizon: 1, lastNewAt: NOW - 60_000 }),
        candidate('hub-pr-reviews', { horizon: 7 }),
        candidate('hub-inbox-spike', { horizon: Number.NaN }),
        candidate('custom-z'),
      ],
      OPTS,
    );
    const meeting = byId(req.watches, 'hub-meeting-up-next');
    expect(meeting.kind).toBe('sample');
    expect(meeting.desk).toBeNull();
    expect(meeting.horizon).toBe(1);
    expect(meeting.lastNewIngestedAt).toBe(NOW - 60_000);
    expect(byId(req.watches, 'hub-pr-reviews').horizon).toBe(1);
    expect(byId(req.watches, 'hub-inbox-spike').horizon).toBe(0);
    expect(byId(req.watches, 'custom-z').horizon).toBe(0);
    expect(byId(req.watches, 'custom-z').lastNewIngestedAt).toBeNull();
  });
});
