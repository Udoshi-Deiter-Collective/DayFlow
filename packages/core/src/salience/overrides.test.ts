import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { affinityFloorApplies, applyOverrides, resolveOverride } from './overrides.js';
import { scoreWidget } from './score.js';
import type { SalienceProfile, SizeTier, WidgetScoringInput } from './types.js';
import { OVERRIDES, V1_GLOBAL_WEIGHTS } from './types.js';

const profile: SalienceProfile = V1_GLOBAL_WEIGHTS;

/** All five tiers for pin-floor coverage. */
const tierArb: fc.Arbitrary<SizeTier> = fc.constantFrom(
  'hero',
  'primary',
  'standard',
  'compact',
  'shelved',
);

/** A base score arbitrary in [0,1]. */
const scoreArb = fc.float({ min: 0, max: 1, noNaN: true });

/** An absolute now epoch (positive ms). */
const nowArb = fc.integer({ min: 0, max: 4_000_000_000_000 });

/** Build a scoring input with chosen override flags via conditional spread (exactOptionalPropertyTypes). */
const buildInput = (opts: {
  widgetId?: string;
  pinned?: boolean;
  muted?: boolean;
  snoozedUntil?: number;
  pinnedTier?: SizeTier;
  deviationSigma?: number;
  alertTier?: 'T0' | 'T1' | 'T2' | 'T3';
  components?: WidgetScoringInput['components'];
}): WidgetScoringInput => ({
  widgetId: opts.widgetId ?? 'w',
  components: opts.components ?? { D: 0, H: 0, A: 0, V: 0, F: 0, N: 0, Q: 0 },
  pinned: opts.pinned ?? false,
  muted: opts.muted ?? false,
  deviationSigma: opts.deviationSigma ?? 0,
  ...(opts.snoozedUntil !== undefined ? { snoozedUntil: opts.snoozedUntil } : {}),
  ...(opts.pinnedTier !== undefined ? { pinnedTier: opts.pinnedTier } : {}),
  ...(opts.alertTier !== undefined ? { alertTier: opts.alertTier } : {}),
});

describe('applyOverrides — pin floor (ENG-07)', () => {
  it('a pinned widget never scores below its tier floor (property)', () => {
    fc.assert(
      fc.property(scoreArb, tierArb, nowArb, (score, tier, now) => {
        const input = buildInput({ pinned: true, pinnedTier: tier });
        const result = applyOverrides(score, input, now);
        return result >= OVERRIDES.PIN_FLOOR[tier];
      }),
    );
  });

  it('defaults the pin floor to the compact tier when no pinnedTier is set', () => {
    const input = buildInput({ pinned: true });
    expect(applyOverrides(0, input, 0)).toBe(OVERRIDES.PIN_FLOOR.compact);
  });

  it('leaves a score already above the floor unchanged', () => {
    const input = buildInput({ pinned: true, pinnedTier: 'standard' });
    expect(applyOverrides(0.9, input, 0)).toBe(0.9);
  });
});

describe('applyOverrides — mute ceiling (ENG-07) + T0 carve-out', () => {
  it('a muted widget with no T0 alert never scores above the shelf ceiling (property)', () => {
    fc.assert(
      fc.property(scoreArb, nowArb, (score, now) => {
        const input = buildInput({ muted: true });
        const result = applyOverrides(score, input, now);
        return result <= OVERRIDES.SHELF_CEILING;
      }),
    );
  });

  it('a muted widget with a T0 alert is EXEMPT from the shelf ceiling (can exceed 0.16)', () => {
    const input = buildInput({ muted: true, alertTier: 'T0' });
    expect(applyOverrides(0.9, input, 0)).toBe(0.9);
  });

  it('a muted widget with a 3-sigma deviation but NO T0/T1 still obeys the mute ceiling (user intent wins over score)', () => {
    const input = buildInput({ muted: true, deviationSigma: 3 });
    expect(applyOverrides(0.9, input, 0)).toBe(OVERRIDES.SHELF_CEILING);
  });
});

describe('applyOverrides — snooze to zero (ENG-07) and precedence', () => {
  it('a snoozed widget (now < snoozedUntil) is exactly 0 (property)', () => {
    fc.assert(
      fc.property(scoreArb, nowArb, (score, now) => {
        const input = buildInput({ snoozedUntil: now + 1 });
        return applyOverrides(score, input, now) === 0;
      }),
    );
  });

  it('a snooze that has expired (now >= snoozedUntil) does NOT zero the score', () => {
    const input = buildInput({ snoozedUntil: 100 });
    expect(applyOverrides(0.5, input, 100)).toBe(0.5);
    expect(applyOverrides(0.5, input, 200)).toBe(0.5);
  });

  it('snooze precedence beats pin — a snoozed+pinned widget is 0 until snoozeUntil', () => {
    const input = buildInput({ pinned: true, pinnedTier: 'hero', snoozedUntil: 100 });
    expect(applyOverrides(0.9, input, 50)).toBe(0);
  });

  it('snooze precedence beats mute carve-out — a snoozed muted+T0 widget is still 0', () => {
    const input = buildInput({ muted: true, alertTier: 'T0', snoozedUntil: 100 });
    expect(applyOverrides(0.9, input, 50)).toBe(0);
  });

  it('is pure of ambient time — only the passed now matters', () => {
    const input = buildInput({ snoozedUntil: 100 });
    // Same args twice -> same result (no clock read).
    expect(applyOverrides(0.5, input, 50)).toBe(applyOverrides(0.5, input, 50));
  });
});

describe('affinityFloorApplies — anti-filter-bubble guard (ENG-08)', () => {
  it('is true above 2.5-sigma or for a T0/T1 alert, false otherwise', () => {
    expect(affinityFloorApplies({ deviationSigma: 2.6 })).toBe(true);
    expect(affinityFloorApplies({ deviationSigma: 2.5 })).toBe(false);
    expect(affinityFloorApplies({ deviationSigma: 0, alertTier: 'T0' })).toBe(true);
    expect(affinityFloorApplies({ deviationSigma: 0, alertTier: 'T1' })).toBe(true);
    expect(affinityFloorApplies({ deviationSigma: 0, alertTier: 'T2' })).toBe(false);
    expect(affinityFloorApplies({ deviationSigma: 0, alertTier: 'T3' })).toBe(false);
    expect(affinityFloorApplies({ deviationSigma: 0 })).toBe(false);
  });

  it('for any anomaly input, Affinity never suppresses below the non-affinity score (property, ENG-08)', () => {
    // Components with a HIGH Affinity (which, were it allowed a negative contribution, would pull
    // the score down). The floor guarantees the final score >= the score computed with F removed.
    fc.assert(
      fc.property(
        fc.record({
          D: fc.float({ min: 0, max: 1, noNaN: true }),
          H: fc.float({ min: 0, max: 1, noNaN: true }),
          A: fc.float({ min: 0, max: 1, noNaN: true }),
          V: fc.float({ min: 0, max: 1, noNaN: true }),
          F: fc.float({ min: Math.fround(-1), max: Math.fround(1), noNaN: true }),
          N: fc.float({ min: 0, max: 1, noNaN: true }),
          Q: fc.float({ min: 0, max: 1, noNaN: true }),
        }),
        fc.oneof(
          fc.record({
            deviationSigma: fc.float({ min: Math.fround(2.51), max: 100, noNaN: true }),
          }),
          fc.record({
            deviationSigma: fc.float({ min: 0, max: 100, noNaN: true }),
            alertTier: fc.constantFrom('T0' as const, 'T1' as const),
          }),
        ),
        (components, anomaly) => {
          const alertTier = 'alertTier' in anomaly ? anomaly.alertTier : undefined;
          const withF = buildInput({
            components,
            deviationSigma: anomaly.deviationSigma,
            ...(alertTier !== undefined ? { alertTier } : {}),
          });
          const withoutF = buildInput({
            components: { ...components, F: 0 },
            deviationSigma: anomaly.deviationSigma,
            ...(alertTier !== undefined ? { alertTier } : {}),
          });
          const sWith = scoreWidget(withF, profile).score;
          const sWithout = scoreWidget(withoutF, profile).score;
          // The anomaly's score is never suppressed below what it would be with no affinity at all.
          return sWith >= sWithout - 1e-12;
        },
      ),
    );
  });

  it('a positive Affinity contribution is unaffected by the floor', () => {
    const components = { D: 0, H: 0, A: 0, V: 0, F: 1, N: 0, Q: 0 } as const;
    const anomaly = buildInput({ components, deviationSigma: 3 });
    const calm = buildInput({ components, deviationSigma: 0 });
    // Positive F survives in both cases; the floor only clamps negatives.
    expect(scoreWidget(anomaly, profile).score).toBeCloseTo(profile.wF, 12);
    expect(scoreWidget(calm, profile).score).toBeCloseTo(profile.wF, 12);
  });

  it('precedence: a muted 3-sigma (no T0/T1) widget obeys the mute ceiling AND its affinity floor coexist (RESEARCH Pitfall 7)', () => {
    // Negative affinity + 3-sigma anomaly. The floor keeps the raw score >= the no-affinity score,
    // but user intent (mute) still caps the FINAL surfaced score at the shelf ceiling.
    const components = { D: 0.5, H: 0.5, A: 0, V: 0, F: -1, N: 0, Q: 0 } as const;
    const input = buildInput({ muted: true, deviationSigma: 3, components });
    const scored = scoreWidget(input, profile);
    const noAffinity = scoreWidget(
      buildInput({ deviationSigma: 3, components: { ...components, F: 0 } }),
      profile,
    );
    // Floor held during scoring: affinity did not drag the raw score below the no-affinity score.
    expect(scored.score).toBeGreaterThanOrEqual(noAffinity.score - 1e-12);
    // User intent still wins: the surfaced score is capped at the mute ceiling.
    const surfaced = applyOverrides(scored.score, input, 0);
    expect(surfaced).toBe(OVERRIDES.SHELF_CEILING);
  });
});

describe('resolveOverride — which override fired (WR-02)', () => {
  it('snooze reports applied snooze and zeroes the score', () => {
    const input = buildInput({ snoozedUntil: 100 });
    expect(resolveOverride(0.9, input, 50)).toEqual({ score: 0, applied: 'snooze' });
  });

  it('snooze still reports snooze when the base score was already 0 (Why says "Snoozed")', () => {
    const input = buildInput({ snoozedUntil: 100 });
    expect(resolveOverride(0, input, 50)).toEqual({ score: 0, applied: 'snooze' });
  });

  it('mute reports applied mute only when the ceiling lowered the score', () => {
    const input = buildInput({ muted: true });
    expect(resolveOverride(0.7, input, 0)).toEqual({
      score: OVERRIDES.SHELF_CEILING,
      applied: 'mute',
    });
    const below = resolveOverride(0.1, input, 0);
    expect(below).toEqual({ score: 0.1 });
    expect('applied' in below).toBe(false);
  });

  it('a muted T0 widget is unchanged and reports no override', () => {
    const input = buildInput({ muted: true, alertTier: 'T0' });
    const r = resolveOverride(0.9, input, 0);
    expect(r).toEqual({ score: 0.9 });
    expect('applied' in r).toBe(false);
  });

  it('pin reports applied pin only when the floor raised the score', () => {
    const input = buildInput({ pinned: true });
    expect(resolveOverride(0.05, input, 0)).toEqual({
      score: OVERRIDES.PIN_FLOOR.compact,
      applied: 'pin',
    });
    const above = resolveOverride(0.5, input, 0);
    expect(above).toEqual({ score: 0.5 });
    expect('applied' in above).toBe(false);
  });

  it('when mute and pin both change the value, the last rule that changed it (pin) is reported', () => {
    const input = buildInput({ muted: true, pinned: true, pinnedTier: 'primary' });
    expect(resolveOverride(0.9, input, 0)).toEqual({
      score: OVERRIDES.PIN_FLOOR.primary,
      applied: 'pin',
    });
  });

  it('when mute lowers and the pin floor does not raise past it, mute is reported', () => {
    const input = buildInput({ muted: true, pinned: true, pinnedTier: 'shelved' });
    expect(resolveOverride(0.9, input, 0)).toEqual({
      score: OVERRIDES.SHELF_CEILING,
      applied: 'mute',
    });
  });

  it('an expired snooze does not fire', () => {
    const input = buildInput({ snoozedUntil: 100 });
    expect(resolveOverride(0.5, input, 100)).toEqual({ score: 0.5 });
  });

  it('resolveOverride(...).score === applyOverrides(...) for any input (back-compat property)', () => {
    fc.assert(
      fc.property(
        scoreArb,
        nowArb,
        fc.boolean(),
        fc.boolean(),
        fc.option(tierArb, { nil: undefined }),
        fc.option(nowArb, { nil: undefined }),
        fc.option(fc.constantFrom('T0' as const, 'T1' as const, 'T2' as const, 'T3' as const), {
          nil: undefined,
        }),
        (score, now, pinned, muted, pinnedTier, snoozedUntil, alertTier) => {
          const input = buildInput({
            pinned,
            muted,
            ...(pinnedTier !== undefined ? { pinnedTier } : {}),
            ...(snoozedUntil !== undefined ? { snoozedUntil } : {}),
            ...(alertTier !== undefined ? { alertTier } : {}),
          });
          return resolveOverride(score, input, now).score === applyOverrides(score, input, now);
        },
      ),
    );
  });
});
