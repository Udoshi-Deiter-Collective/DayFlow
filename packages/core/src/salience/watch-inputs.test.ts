import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { HorizonLens } from '../tuning/types.js';
import {
  DEEP_LINK_ACTIONABILITY,
  HORIZON_WINDOWS,
  PROVISIONAL_MIN_DAYS,
  STORY_MAD_FLOOR,
  type WatchInputContext,
  type WatchScoringParams,
  watchEvidence,
  watchScoringInput,
} from './watch-inputs.js';

const HOUR_MS = 3_600_000;
const TICK_MS = 60_000;
/** A fixed epoch hour well inside the safe-integer range; no ambient clock in tests either. */
const NOW_HOUR = 495_000;
const NOW = NOW_HOUR * HOUR_MS + 30 * 60_000;

/** Base context: a desk Watch with no counts, nothing new, neutral affinity. */
const ctxWith = (overrides: Partial<WatchInputContext> = {}): WatchInputContext => ({
  widgetId: 'watch:world',
  kind: 'desk',
  hourlyCounts: new Map(),
  lastNewIngestedAt: null,
  hasDeepLink: false,
  actionable: false,
  horizon: 0,
  affinity: 0.5,
  pinned: false,
  muted: false,
  shelved: false,
  faucetClosed: false,
  ...overrides,
});

const paramsWith = (overrides: Partial<WatchScoringParams> = {}): WatchScoringParams => ({
  now: NOW,
  tickIntervalMs: TICK_MS,
  halfLifeHours: 72,
  horizonLens: 'baseline_30d',
  ...overrides,
});

/** `days` days of history at `perHour` stories every hour, plus a trailing `windowHours` override. */
const flatHistory = (
  days: number,
  perHour: number,
  trailing: { readonly hours: number; readonly perHour: number } | null,
): Map<number, number> => {
  const counts = new Map<number, number>();
  for (let h = NOW_HOUR - days * 24 - 24; h <= NOW_HOUR; h += 1) {
    counts.set(h, perHour);
  }
  if (trailing !== null) {
    for (let h = NOW_HOUR - trailing.hours + 1; h <= NOW_HOUR; h += 1) {
      counts.set(h, trailing.perHour);
    }
  }
  return counts;
};

/** History only on the W-hour windows of the listed day offsets, plus the trailing window. */
const windowHistory = (
  perDay: ReadonlyMap<number, number>,
  windowHours: number,
  trailingTotal: number,
): Map<number, number> => {
  const counts = new Map<number, number>();
  for (const [d, total] of perDay) {
    const end = NOW_HOUR - d * 24;
    counts.set(end, total);
    for (let h = end - windowHours + 1; h < end; h += 1) {
      counts.set(h, 0);
    }
  }
  counts.set(NOW_HOUR, trailingTotal);
  return counts;
};

describe('watch-inputs constants', () => {
  it('pins the [ASSUMED] tuning constants and lens windows', () => {
    expect(STORY_MAD_FLOOR).toBeCloseTo(1 / 1.4826, 12);
    expect(DEEP_LINK_ACTIONABILITY).toBe(0.4);
    expect(PROVISIONAL_MIN_DAYS).toBe(7);
    expect(HORIZON_WINDOWS).toEqual({
      intraday: { windowHours: 3, historyDays: 7 },
      baseline_30d: { windowHours: 3, historyDays: 28 },
      long_horizon: { windowHours: 24, historyDays: 90 },
    });
  });
});

describe('watchScoringInput — Deviation', () => {
  it('a 5x spike against a flat 1/hour history yields D > 0 and sigma > 2', () => {
    const ctx = ctxWith({ hourlyCounts: flatHistory(28, 1, { hours: 3, perHour: 5 }) });
    const out = watchScoringInput(ctx, paramsWith());
    expect(out.components.D).toBeGreaterThan(0);
    expect(out.deviationSigma).toBeGreaterThan(2);
  });

  it('an all-zero history (MAD 0) still deviates thanks to the MAD floor', () => {
    const perDay = new Map<number, number>();
    for (let d = 1; d <= 28; d += 1) {
      perDay.set(d, 0);
    }
    const ctx = ctxWith({ hourlyCounts: windowHistory(perDay, 3, 5) });
    const out = watchScoringInput(ctx, paramsWith());
    expect(out.components.D).toBeGreaterThan(0);
    expect(out.deviationSigma).toBeGreaterThan(2);
  });

  it('fewer than 7 days of history is provisional: D = 0 but N and Q still computed', () => {
    const perDay = new Map<number, number>();
    for (let d = 1; d <= 6; d += 1) {
      perDay.set(d, 1);
    }
    const ctx = ctxWith({
      hourlyCounts: windowHistory(perDay, 3, 50),
      lastNewIngestedAt: NOW - TICK_MS,
    });
    const out = watchScoringInput(ctx, paramsWith());
    expect(out.components.D).toBe(0);
    expect(out.deviationSigma).toBe(0);
    expect(out.components.N).toBeGreaterThan(0);
    expect(out.components.Q).toBeGreaterThan(0);
  });

  it('exactly 7 days of history leaves the provisional state', () => {
    const perDay = new Map<number, number>();
    for (let d = 1; d <= 7; d += 1) {
      perDay.set(d, 1);
    }
    const out = watchScoringInput(
      ctxWith({ hourlyCounts: windowHistory(perDay, 3, 50) }),
      paramsWith(),
    );
    expect(out.components.D).toBeGreaterThan(0);
  });

  it('days with no data inside the history span count as genuine zero windows', () => {
    // Days 1..7 and 20 have data; 8..19 are inside the span and therefore zero-story windows.
    const perDay = new Map<number, number>();
    for (let d = 1; d <= 7; d += 1) {
      perDay.set(d, 4);
    }
    perDay.set(20, 4);
    const sparse = watchEvidence(
      ctxWith({ hourlyCounts: windowHistory(perDay, 3, 4) }),
      paramsWith(),
    );
    expect(sparse.historyDays).toBe(8);
    // median of 8 fours and 12 zeros is 0 → ratio = 4 / max(0, 1) = 4
    expect(sparse.usualRatio).toBe(4);
  });

  it('the Time-Horizon Lens changes the comparison: same counts, different D', () => {
    // A busy recent week (15 per window) on top of an older quiet baseline (3 per window).
    const perDay = new Map<number, number>();
    for (let d = 1; d <= 28; d += 1) {
      perDay.set(d, d <= 7 ? 15 : 3);
    }
    const ctx = ctxWith({ hourlyCounts: windowHistory(perDay, 3, 15) });
    const intraday = watchScoringInput(ctx, paramsWith({ horizonLens: 'intraday' }));
    const month = watchScoringInput(ctx, paramsWith({ horizonLens: 'baseline_30d' }));
    const long = watchScoringInput(ctx, paramsWith({ horizonLens: 'long_horizon' }));
    expect(intraday.components.D).toBe(0);
    expect(month.components.D).toBeGreaterThan(0);
    expect(long.components.D).toBeGreaterThan(0);
    const lenses: readonly HorizonLens[] = ['intraday', 'baseline_30d', 'long_horizon'];
    const ds = new Set(
      lenses.map((horizonLens) => watchScoringInput(ctx, paramsWith({ horizonLens })).components.D),
    );
    expect(ds.size).toBeGreaterThan(1);
  });

  it('long_horizon sees a burst earlier today that the 3-hour lenses miss', () => {
    const counts = flatHistory(28, 1, null);
    for (let h = NOW_HOUR - 10; h <= NOW_HOUR - 5; h += 1) {
      counts.set(h, 10);
    }
    const ctx = ctxWith({ hourlyCounts: counts });
    expect(watchScoringInput(ctx, paramsWith({ horizonLens: 'baseline_30d' })).components.D).toBe(
      0,
    );
    expect(
      watchScoringInput(ctx, paramsWith({ horizonLens: 'long_horizon' })).components.D,
    ).toBeGreaterThan(0);
  });

  it('long_horizon reaches 90 days back where baseline_30d stops at 28', () => {
    const perDay = new Map<number, number>();
    for (let d = 60; d <= 70; d += 1) {
      perDay.set(d, 2);
    }
    const ctx = ctxWith({ hourlyCounts: windowHistory(perDay, 24, 2) });
    expect(watchEvidence(ctx, paramsWith({ horizonLens: 'baseline_30d' })).historyDays).toBe(0);
    expect(watchEvidence(ctx, paramsWith({ horizonLens: 'long_horizon' })).historyDays).toBe(11);
  });
});

describe('watchScoringInput — Volatility', () => {
  it('a jump from the previous window raises V; a steady window leaves V at 0', () => {
    const steady = watchScoringInput(
      ctxWith({ hourlyCounts: flatHistory(28, 1, null) }),
      paramsWith(),
    );
    expect(steady.components.V).toBe(0);
    const jump = watchScoringInput(
      ctxWith({ hourlyCounts: flatHistory(28, 1, { hours: 3, perHour: 2 }) }),
      paramsWith(),
    );
    expect(jump.components.V).toBeGreaterThan(0);
    expect(jump.components.V).toBeLessThanOrEqual(1);
  });

  it('V saturates at 1 for a very large jump', () => {
    const out = watchScoringInput(
      ctxWith({ hourlyCounts: flatHistory(28, 1, { hours: 3, perHour: 100 }) }),
      paramsWith(),
    );
    expect(out.components.V).toBe(1);
  });
});

describe('watchScoringInput — Novelty and Quietude', () => {
  it('N = 1 at ingestion and decays linearly to 0 at 3 ticks', () => {
    const at = (age: number): number =>
      watchScoringInput(ctxWith({ lastNewIngestedAt: NOW - age }), paramsWith()).components.N;
    expect(at(0)).toBe(1);
    expect(at(1.5 * TICK_MS)).toBeCloseTo(0.5, 12);
    expect(at(3 * TICK_MS)).toBe(0);
    expect(at(10 * TICK_MS)).toBe(0);
  });

  it('N = 0 and Q = 1 when nothing new has ever arrived', () => {
    const out = watchScoringInput(ctxWith(), paramsWith());
    expect(out.components.N).toBe(0);
    expect(out.components.Q).toBe(1);
  });

  it('Q = min(1, hoursSinceNew / halfLifeHours) and the half-life changes it', () => {
    const ctx = ctxWith({ lastNewIngestedAt: NOW - 12 * HOUR_MS });
    const fast = watchScoringInput(ctx, paramsWith({ halfLifeHours: 24 }));
    const slow = watchScoringInput(ctx, paramsWith({ halfLifeHours: 168 }));
    expect(fast.components.Q).toBeCloseTo(0.5, 12);
    expect(slow.components.Q).toBeCloseTo(12 / 168, 12);
    const stale = watchScoringInput(
      ctxWith({ lastNewIngestedAt: NOW - 500 * HOUR_MS }),
      paramsWith({ halfLifeHours: 24 }),
    );
    expect(stale.components.Q).toBe(1);
  });
});

describe('watchScoringInput — Actionability, Horizon, Affinity', () => {
  it('A = 0.4 for a desk with a deep link or an actionable weather-day; else 0', () => {
    const a = (o: Partial<WatchInputContext>): number =>
      watchScoringInput(ctxWith(o), paramsWith()).components.A;
    expect(a({ kind: 'desk', hasDeepLink: true })).toBe(0.4);
    expect(a({ kind: 'desk', hasDeepLink: false, actionable: true })).toBe(0);
    expect(a({ kind: 'weather-day', actionable: true })).toBe(0.4);
    expect(a({ kind: 'weather-day', actionable: false, hasDeepLink: true })).toBe(0);
    expect(a({ kind: 'sample', hasDeepLink: true, actionable: true })).toBe(0);
  });

  it('H and F pass through clamped to [0,1]', () => {
    const out = watchScoringInput(ctxWith({ horizon: 1.7, affinity: -0.2 }), paramsWith());
    expect(out.components.H).toBe(1);
    expect(out.components.F).toBe(0);
    const mid = watchScoringInput(ctxWith({ horizon: 0.25, affinity: 0.8 }), paramsWith());
    expect(mid.components.H).toBe(0.25);
    expect(mid.components.F).toBe(0.8);
  });
});

describe('watchScoringInput — sample Watches and Source Faucets', () => {
  const spiky = flatHistory(28, 1, { hours: 3, perHour: 20 });

  it('a sample Watch never deviates or moves: D = V = 0, sigma 0', () => {
    const out = watchScoringInput(
      ctxWith({ kind: 'sample', hourlyCounts: spiky, horizon: 0.3, affinity: 0.6 }),
      paramsWith(),
    );
    expect(out.components.D).toBe(0);
    expect(out.components.V).toBe(0);
    expect(out.deviationSigma).toBe(0);
    expect(out.components.H).toBe(0.3);
    expect(out.components.F).toBe(0.6);
  });

  it('a closed faucet ignores counts: D = V = N = 0', () => {
    const out = watchScoringInput(
      ctxWith({ hourlyCounts: spiky, faucetClosed: true, lastNewIngestedAt: NOW }),
      paramsWith(),
    );
    expect(out.components.D).toBe(0);
    expect(out.components.V).toBe(0);
    expect(out.components.N).toBe(0);
    expect(out.deviationSigma).toBe(0);
  });
});

describe('watchScoringInput — flags and optional fields', () => {
  it('muted or shelved Watches output muted: true', () => {
    expect(watchScoringInput(ctxWith({ muted: true }), paramsWith()).muted).toBe(true);
    expect(watchScoringInput(ctxWith({ shelved: true }), paramsWith()).muted).toBe(true);
    expect(watchScoringInput(ctxWith(), paramsWith()).muted).toBe(false);
  });

  it('passes pinned through and snoozedUntil/templateRank only when present', () => {
    const bare = watchScoringInput(ctxWith(), paramsWith());
    expect(bare.pinned).toBe(false);
    expect('snoozedUntil' in bare).toBe(false);
    expect('templateRank' in bare).toBe(false);
    expect('alertTier' in bare).toBe(false);
    const full = watchScoringInput(
      ctxWith({ pinned: true, snoozedUntil: NOW + HOUR_MS, templateRank: 2 }),
      paramsWith(),
    );
    expect(full.pinned).toBe(true);
    expect(full.snoozedUntil).toBe(NOW + HOUR_MS);
    expect(full.templateRank).toBe(2);
    expect(full.widgetId).toBe('watch:world');
  });
});

describe('watchEvidence', () => {
  it('reports the usual ratio, hours since new and history days', () => {
    const ev = watchEvidence(
      ctxWith({
        hourlyCounts: flatHistory(28, 1, { hours: 3, perHour: 5 }),
        lastNewIngestedAt: NOW - 2.25 * HOUR_MS,
      }),
      paramsWith(),
    );
    expect(ev.usualRatio).toBe(5);
    expect(ev.hoursSinceNew).toBe(2.3);
    expect(ev.historyDays).toBe(28);
  });

  it('usualRatio is null while provisional, for samples and for closed faucets', () => {
    const perDay = new Map<number, number>([
      [1, 1],
      [2, 1],
    ]);
    const provisional = watchEvidence(
      ctxWith({ hourlyCounts: windowHistory(perDay, 3, 4) }),
      paramsWith(),
    );
    expect(provisional.usualRatio).toBeNull();
    expect(provisional.historyDays).toBe(2);
    expect(provisional.hoursSinceNew).toBeNull();
    const counts = flatHistory(28, 1, null);
    expect(
      watchEvidence(ctxWith({ kind: 'sample', hourlyCounts: counts }), paramsWith()).usualRatio,
    ).toBeNull();
    expect(
      watchEvidence(ctxWith({ faucetClosed: true, hourlyCounts: counts }), paramsWith()).usualRatio,
    ).toBeNull();
  });

  it('never reports negative hours for a future ingestion stamp', () => {
    const ev = watchEvidence(ctxWith({ lastNewIngestedAt: NOW + HOUR_MS }), paramsWith());
    expect(ev.hoursSinceNew).toBe(0);
  });
});

describe('watchScoringInput — properties', () => {
  const lensArb = fc.constantFrom<HorizonLens>('intraday', 'baseline_30d', 'long_horizon');
  const kindArb = fc.constantFrom<WatchInputContext['kind']>('desk', 'weather-day', 'sample');
  const countsArb = fc
    .array(fc.tuple(fc.integer({ min: 0, max: 90 * 24 + 48 }), fc.integer({ min: 0, max: 500 })), {
      maxLength: 400,
    })
    .map((pairs) => new Map(pairs.map(([back, n]) => [NOW_HOUR - back, n] as const)));
  const ctxArb = fc.record({
    kind: kindArb,
    hourlyCounts: countsArb,
    lastNewIngestedAt: fc.option(fc.integer({ min: 0, max: NOW + 10 * HOUR_MS }), { nil: null }),
    hasDeepLink: fc.boolean(),
    actionable: fc.boolean(),
    horizon: fc.double({ min: -2, max: 2, noNaN: true }),
    affinity: fc.double({ min: -2, max: 2, noNaN: true }),
    faucetClosed: fc.boolean(),
  });
  const paramsArb = fc.record({
    now: fc.integer({ min: 0, max: NOW * 2 }),
    tickIntervalMs: fc.integer({ min: 1, max: 3_600_000 }),
    halfLifeHours: fc.integer({ min: 24, max: 168 }),
    horizonLens: lensArb,
  });

  it('every component stays in [0,1] and sigma is finite for hostile inputs', () => {
    fc.assert(
      fc.property(ctxArb, paramsArb, (partial, params) => {
        const out = watchScoringInput(ctxWith(partial), params);
        const values = Object.values(out.components);
        return values.every((v) => v >= 0 && v <= 1) && Number.isFinite(out.deviationSigma);
      }),
      { numRuns: 150 },
    );
  });

  it('is deterministic: identical inputs give deep-equal outputs', () => {
    fc.assert(
      fc.property(ctxArb, paramsArb, (partial, params) => {
        const ctx = ctxWith(partial);
        expect(watchScoringInput(ctx, params)).toEqual(watchScoringInput(ctx, params));
        expect(watchEvidence(ctx, params)).toEqual(watchEvidence(ctx, params));
      }),
      { numRuns: 100 },
    );
  });
});
