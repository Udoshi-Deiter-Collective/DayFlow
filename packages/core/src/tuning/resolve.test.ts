import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { V1_GLOBAL_WEIGHTS } from '../salience/types.js';
import { clampOffset, resolveSalienceWeights } from './resolve.js';
import type { SalienceWeightOffsets, TuningProfile } from './types.js';

const OFFSET_KEYS: readonly (keyof SalienceWeightOffsets)[] = [
  'wD',
  'wH',
  'wA',
  'wV',
  'wF',
  'wN',
  'wQ',
];

/** Build a minimal TuningProfile around the given offsets (defaults elsewhere are irrelevant). */
const profileWith = (
  salienceOffsets: SalienceWeightOffsets,
  overrides: Partial<TuningProfile> = {},
): TuningProfile => ({
  schemaVersion: 1,
  profileId: 'p-test',
  disclosureLevel: 'L1',
  activePreset: 'custom',
  salienceOffsets,
  intake: {
    halfLifeHours: 72,
    diversityFloorPct: 20,
    indieBias: 50,
    dropCap: 5,
    calmHeadlines: false,
    scrollFriction: 'finite',
    intentionalGate: { enabled: false, gatedSourceIds: [], releaseCondition: 'manual_release' },
  },
  attention: {
    density: 'comfortable',
    bandwidth: 'brief_2m',
    horizonLens: 'baseline_30d',
    sensory: 'standard',
    interruptPreset: 'important',
    refreshMultiplier: 1,
    attentionBudgetMin: null,
    privacyCurtainActive: false,
    essentialOnlyActive: false,
    rapidKeyboardTriage: false,
  },
  chronotype: 'midday',
  schedule: [],
  aiAutonomy: 'off',
  lockedKnobs: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const offsetArb: fc.Arbitrary<SalienceWeightOffsets> = fc.record({
  wD: fc.float({ min: -5, max: 5, noNaN: true }),
  wH: fc.float({ min: -5, max: 5, noNaN: true }),
  wA: fc.float({ min: -5, max: 5, noNaN: true }),
  wV: fc.float({ min: -5, max: 5, noNaN: true }),
  wF: fc.float({ min: -5, max: 5, noNaN: true }),
  wN: fc.float({ min: -5, max: 5, noNaN: true }),
  wQ: fc.float({ min: -5, max: 5, noNaN: true }),
});

describe('clampOffset (±0.08 hard bound, T-04-09)', () => {
  it('passes values already inside the band through unchanged', () => {
    expect(clampOffset(0)).toBe(0);
    expect(clampOffset(0.05)).toBe(0.05);
    expect(clampOffset(-0.05)).toBe(-0.05);
    expect(clampOffset(0.08)).toBe(0.08);
    expect(clampOffset(-0.08)).toBe(-0.08);
  });

  it('clamps extreme values to the ±0.08 edges', () => {
    expect(clampOffset(5)).toBe(0.08);
    expect(clampOffset(-3)).toBe(-0.08);
    expect(clampOffset(Number.POSITIVE_INFINITY)).toBe(0.08);
    expect(clampOffset(Number.NEGATIVE_INFINITY)).toBe(-0.08);
  });

  it('property: result is always within [-0.08, +0.08] for any finite input', () => {
    fc.assert(
      fc.property(fc.float({ min: -5, max: 5, noNaN: true }), (x) => {
        const y = clampOffset(x);
        return y >= -0.08 && y <= 0.08;
      }),
    );
  });
});

describe('resolveSalienceWeights (TUNE-01)', () => {
  it('property: every resolved weight = base + clamp(offset, ±0.08), even for extreme offsets', () => {
    fc.assert(
      fc.property(offsetArb, (offsets) => {
        const resolved = resolveSalienceWeights(V1_GLOBAL_WEIGHTS, profileWith(offsets));
        for (const key of OFFSET_KEYS) {
          const expected = V1_GLOBAL_WEIGHTS[key] + clampOffset(offsets[key]);
          if (resolved.profile[key] !== expected) {
            return false;
          }
        }
        return true;
      }),
    );
  });

  it('property: no resolved offset exceeds ±0.08 even when the input offset is 5.0 or -3.0', () => {
    fc.assert(
      fc.property(offsetArb, (offsets) => {
        const resolved = resolveSalienceWeights(V1_GLOBAL_WEIGHTS, profileWith(offsets));
        for (const key of OFFSET_KEYS) {
          const delta = resolved.profile[key] - V1_GLOBAL_WEIGHTS[key];
          if (delta < -0.08 - 1e-12 || delta > 0.08 + 1e-12) {
            return false;
          }
        }
        return true;
      }),
    );
  });

  it('resolves the base verbatim when all offsets are zero', () => {
    const zero: SalienceWeightOffsets = { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 };
    const resolved = resolveSalienceWeights(V1_GLOBAL_WEIGHTS, profileWith(zero));
    expect(resolved.profile).toEqual(V1_GLOBAL_WEIGHTS);
  });

  it('exposes the Quietude half-life from intake.halfLifeHours', () => {
    const zero: SalienceWeightOffsets = { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 };
    const resolved = resolveSalienceWeights(
      V1_GLOBAL_WEIGHTS,
      profileWith(zero, {
        intake: {
          halfLifeHours: 120,
          diversityFloorPct: 20,
          indieBias: 50,
          dropCap: 5,
          calmHeadlines: false,
          scrollFriction: 'finite',
          intentionalGate: {
            enabled: false,
            gatedSourceIds: [],
            releaseCondition: 'manual_release',
          },
        },
      }),
    );
    expect(resolved.quietudeHalfLifeHours).toBe(120);
  });

  it("sensory 'still' override sets dwell 10 ticks and move budget 1/hr (§5.2)", () => {
    const zero: SalienceWeightOffsets = { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 };
    const stillProfile = profileWith(zero, {
      attention: {
        density: 'comfortable',
        bandwidth: 'brief_2m',
        horizonLens: 'baseline_30d',
        sensory: 'still',
        interruptPreset: 'important',
        refreshMultiplier: 1,
        attentionBudgetMin: null,
        privacyCurtainActive: false,
        essentialOnlyActive: false,
        rapidKeyboardTriage: false,
      },
    });
    const resolved = resolveSalienceWeights(V1_GLOBAL_WEIGHTS, stillProfile);
    expect(resolved.dwellTicks).toBe(10);
    expect(resolved.moveBudgetPerHour).toBe(1);
  });

  it('essentialOnlyActive override forces dwell 10 ticks (§5.2)', () => {
    const zero: SalienceWeightOffsets = { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 };
    const essentialProfile = profileWith(zero, {
      attention: {
        density: 'comfortable',
        bandwidth: 'brief_2m',
        horizonLens: 'baseline_30d',
        sensory: 'standard',
        interruptPreset: 'important',
        refreshMultiplier: 1,
        attentionBudgetMin: null,
        privacyCurtainActive: false,
        essentialOnlyActive: true,
        rapidKeyboardTriage: false,
      },
    });
    const resolved = resolveSalienceWeights(V1_GLOBAL_WEIGHTS, essentialProfile);
    expect(resolved.dwellTicks).toBe(10);
  });

  it('standard sensory, non-essential resolves default dwell 2 ticks / budget 3/hr', () => {
    const zero: SalienceWeightOffsets = { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 };
    const resolved = resolveSalienceWeights(V1_GLOBAL_WEIGHTS, profileWith(zero));
    expect(resolved.dwellTicks).toBe(2);
    expect(resolved.moveBudgetPerHour).toBe(3);
  });

  it('is a pure function: same (base, tuning) deep-equals across calls, no clock/entropy', () => {
    const offsets: SalienceWeightOffsets = {
      wD: 0.02,
      wH: -0.03,
      wA: 0,
      wV: 0.01,
      wF: 0,
      wN: -0.01,
      wQ: 0.04,
    };
    const profile = profileWith(offsets);
    const a = resolveSalienceWeights(V1_GLOBAL_WEIGHTS, profile);
    const b = resolveSalienceWeights(V1_GLOBAL_WEIGHTS, profile);
    expect(a).toEqual(b);
  });
});
