import { describe, expect, it } from 'vitest';
import {
  AFFINITY_HALF_LIFE_DAYS,
  type InteractionEvent,
  isPositive,
  updateAffinity,
} from './affinity.js';

const DAY_MS = 86_400_000;
const T0 = 1_700_000_000_000; // a fixed epoch anchor; all time is an argument

/** Terse interaction-event builder. */
const ev = (
  over: Partial<InteractionEvent> & Pick<InteractionEvent, 'kind'>,
): InteractionEvent => ({
  widgetId: 'w1',
  atMs: T0,
  ...over,
});

describe('AFFINITY_HALF_LIFE_DAYS', () => {
  it('is the plan-normative 21 days', () => {
    expect(AFFINITY_HALF_LIFE_DAYS).toBe(21);
  });
});

describe('isPositive — signal classification (plan §6.1 #1, exact 1.2 s threshold)', () => {
  it('classifies a dwell strictly above 1200 ms as positive', () => {
    expect(isPositive(ev({ kind: 'dwell', dwellMs: 1201 }))).toBe(true);
  });

  it('classifies a dwell at or below 1200 ms as NOT positive (neutral/negative band)', () => {
    expect(isPositive(ev({ kind: 'dwell', dwellMs: 1200 }))).toBe(false);
    expect(isPositive(ev({ kind: 'dwell', dwellMs: 800 }))).toBe(false);
  });

  it('classifies expand, deeplink, save, hero_up as positive', () => {
    expect(isPositive(ev({ kind: 'expand' }))).toBe(true);
    expect(isPositive(ev({ kind: 'deeplink' }))).toBe(true);
    expect(isPositive(ev({ kind: 'save' }))).toBe(true);
    expect(isPositive(ev({ kind: 'hero_up' }))).toBe(true);
  });

  it('classifies dismiss, snooze, hero_down as NOT positive', () => {
    expect(isPositive(ev({ kind: 'dismiss' }))).toBe(false);
    expect(isPositive(ev({ kind: 'snooze' }))).toBe(false);
    expect(isPositive(ev({ kind: 'hero_down' }))).toBe(false);
  });
});

describe('updateAffinity — 21-day half-life EWMA', () => {
  it('halves a single positive contribution after exactly 21 days of decay (within 1e-9)', () => {
    // The value immediately after one positive signal (asOf == event time → no decay yet).
    const contribAtT0 = updateAffinity(new Map(), [ev({ kind: 'hero_up', atMs: T0 })], T0).get(
      'w1',
    ) as number;
    // The SAME single signal, now observed exactly one half-life later: the EWMA has forgotten half.
    const contribDecayed = updateAffinity(
      new Map(),
      [ev({ kind: 'hero_up', atMs: T0 })],
      T0 + AFFINITY_HALF_LIFE_DAYS * DAY_MS,
    ).get('w1') as number;
    expect(contribDecayed).toBeCloseTo(contribAtT0 / 2, 9);
  });

  it('raises affinity toward a bounded ceiling under a continuous positive stream', () => {
    const events: InteractionEvent[] = [];
    for (let d = 0; d < 60; d++) {
      events.push(ev({ kind: 'hero_up', atMs: T0 + d * DAY_MS }));
    }
    const result = updateAffinity(new Map(), events, T0 + 60 * DAY_MS);
    const v = result.get('w1') ?? 0;
    expect(v).toBeGreaterThan(0.5);
    expect(v).toBeLessThanOrEqual(1); // clamped into the scorer's [0,1] F range
  });

  it('lowers affinity below the neutral midpoint under repeated negative signals', () => {
    const events: InteractionEvent[] = [];
    for (let d = 0; d < 30; d++) {
      events.push(ev({ kind: 'dismiss', atMs: T0 + d * DAY_MS }));
    }
    const result = updateAffinity(new Map(), events, T0 + 30 * DAY_MS);
    const v = result.get('w1') ?? 0;
    expect(v).toBeLessThan(0.5);
    expect(v).toBeGreaterThanOrEqual(0); // clamped into [0,1]
  });

  it('is deterministic: the same ordered sequence yields a deep-equal map twice', () => {
    const events: InteractionEvent[] = [
      ev({ kind: 'hero_up', atMs: T0 }),
      ev({ kind: 'expand', atMs: T0 + DAY_MS, widgetId: 'w2' }),
      ev({ kind: 'dismiss', atMs: T0 + 2 * DAY_MS }),
      ev({ kind: 'save', atMs: T0 + 3 * DAY_MS, widgetId: 'w2' }),
    ];
    const asOf = T0 + 4 * DAY_MS;
    const a = updateAffinity(new Map(), events, asOf);
    const b = updateAffinity(new Map(), events, asOf);
    expect(a).toEqual(b);
  });

  it('tracks multiple widgets independently', () => {
    const events: InteractionEvent[] = [
      ev({ kind: 'hero_up', widgetId: 'liked' }),
      ev({ kind: 'dismiss', widgetId: 'disliked' }),
    ];
    const result = updateAffinity(new Map(), events, T0);
    expect(result.get('liked') ?? 0).toBeGreaterThan(result.get('disliked') ?? 1);
  });

  it('treats a neutral dwell (<= 1200 ms) as neither positive nor negative (no change)', () => {
    const result = updateAffinity(new Map(), [ev({ kind: 'dwell', dwellMs: 900 })], T0);
    // A neutral event leaves affinity at the starting midpoint (0.5) — it neither lifts nor lowers.
    expect(result.get('w1') ?? 0.5).toBeCloseTo(0.5, 9);
  });

  it('carries a prior widget with NO event this round forward unchanged (no decay anchor)', () => {
    // 'carried' is in prior but has no event; 'touched' has one. The carried widget has no Δt anchor,
    // so it is returned unchanged — exercising the `last === undefined` carry-forward branch.
    const prior = new Map<string, number>([['carried', 0.73]]);
    const result = updateAffinity(prior, [ev({ kind: 'hero_up', widgetId: 'touched' })], T0);
    expect(result.get('carried')).toBeCloseTo(0.73, 9);
    expect(result.get('touched') ?? 0).toBeGreaterThan(0.5);
  });

  it('clamps a prior value above 1 down to 1 and below 0 up to 0 (both clamp01 arms)', () => {
    // Out-of-range prior values are clamped into the scorer's [0,1] F domain on carry-forward.
    const prior = new Map<string, number>([
      ['hi', 1.9],
      ['lo', -0.4],
    ]);
    const result = updateAffinity(prior, [], T0);
    expect(result.get('hi')).toBe(1);
    expect(result.get('lo')).toBe(0);
  });
});
