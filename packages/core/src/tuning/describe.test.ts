import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { describeTuningProfile, type TuningCard, type TuningCardId } from './describe.js';
import type {
  BandwidthDepth,
  HorizonLens,
  SalienceWeightOffsets,
  SensoryMode,
  TuningPresetId,
  TuningProfile,
} from './types.js';
import { BUILT_IN_PRESETS } from './types.js';

const ZERO: SalienceWeightOffsets = { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 };

/** The day-0 orient profile; every test spreads its own overrides on top. */
const BASE: TuningProfile = {
  schemaVersion: 1,
  profileId: 'p-test',
  disclosureLevel: 'L1',
  activePreset: 'orient',
  salienceOffsets: ZERO,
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
    bandwidth: 'orient_30s',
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
};

const withAttention = (a: Partial<TuningProfile['attention']>): TuningProfile => ({
  ...BASE,
  attention: { ...BASE.attention, ...a },
});

const withIntake = (i: Partial<TuningProfile['intake']>): TuningProfile => ({
  ...BASE,
  intake: { ...BASE.intake, ...i },
});

const card = (profile: TuningProfile, id: TuningCardId): TuningCard | undefined =>
  describeTuningProfile(profile).cards.find((c) => c.id === id);

const body = (profile: TuningProfile, id: TuningCardId): string => card(profile, id)?.body ?? '';

describe('describeTuningProfile — summary and core cards', () => {
  it('describes the default orient profile with the six core cards in order', () => {
    const d = describeTuningProfile(BASE);
    expect(d.summary).toBe('Balanced: you see a broad picture of your day.');
    expect(d.cards.map((c) => c.id)).toEqual([
      'preset',
      'bandwidth',
      'horizon',
      'sensory',
      'intake',
      'offsets',
    ]);
    for (const c of d.cards) {
      expect(c.title.length).toBeGreaterThan(0);
      expect(c.body.length).toBeGreaterThan(0);
    }
    expect(body(BASE, 'offsets')).toBe('No adjustments from the preset.');
  });

  it('summarises every preset with its fixed phrase', () => {
    const expected: Readonly<Record<TuningPresetId, string>> = {
      orient: 'Balanced: you see a broad picture of your day.',
      focus: 'Focused: upcoming deadlines come first.',
      markets: 'Markets: movement and surprises come first.',
      culture: 'Discovery: new and favourite things come first.',
      essential: 'Essential only: just what needs you.',
      custom: 'Custom: your own balance.',
    };
    for (const [id, summary] of Object.entries(expected) as [TuningPresetId, string][]) {
      const d = describeTuningProfile({ ...BASE, activePreset: id });
      expect(d.summary).toBe(summary);
      expect(body({ ...BASE, activePreset: id }, 'preset')).toContain(summary);
    }
  });

  it('mentions essential-only mode on the preset card when it is on', () => {
    expect(body(withAttention({ essentialOnlyActive: true }), 'preset')).toContain(
      'Essential-only mode is on',
    );
    expect(body(BASE, 'preset')).not.toContain('Essential-only');
  });

  it('describes each bandwidth, horizon lens and sensory mode', () => {
    const bw: Readonly<Record<BandwidthDepth, string>> = {
      orient_30s: 'About 30 seconds a visit',
      brief_2m: 'About 2 minutes',
      deep_10m: 'About 10 minutes',
    };
    for (const [k, v] of Object.entries(bw) as [BandwidthDepth, string][]) {
      expect(body(withAttention({ bandwidth: k }), 'bandwidth')).toContain(v);
    }
    const hz: Readonly<Record<HorizonLens, string>> = {
      intraday: 'Compares today with the past week',
      baseline_30d: 'Compares with your last month',
      long_horizon: 'Looks across the last three months',
    };
    for (const [k, v] of Object.entries(hz) as [HorizonLens, string][]) {
      expect(body(withAttention({ horizonLens: k }), 'horizon')).toContain(v);
    }
    const sn: Readonly<Record<SensoryMode, string>> = {
      standard: 'Layout updates gently when things change',
      still: 'layout stays still',
      texture_first: 'Fewer animations, more texture',
    };
    for (const [k, v] of Object.entries(sn) as [SensoryMode, string][]) {
      expect(body(withAttention({ sensory: k }), 'sensory')).toContain(v);
    }
    expect(body(withAttention({ sensory: 'still' }), 'sensory')).toContain('10 ticks');
  });
});

describe('describeTuningProfile — offsets', () => {
  it('describes a positive offset as "more …" with its signed value', () => {
    const b = body({ ...BASE, salienceOffsets: { ...ZERO, wH: 0.06 } }, 'offsets');
    expect(b).toContain('more upcoming deadlines');
    expect(b).toContain('+0.06');
  });

  it('describes a negative offset as "fewer …"', () => {
    const b = body({ ...BASE, salienceOffsets: { ...ZERO, wN: -0.05 } }, 'offsets');
    expect(b).toContain('fewer new things');
    expect(b).toContain('-0.05');
  });

  it('describes the clamped value, never the raw one', () => {
    const b = body({ ...BASE, salienceOffsets: { ...ZERO, wD: 0.2, wQ: -3 } }, 'offsets');
    expect(b).toContain('more surprises (+0.08)');
    expect(b).toContain('fewer quiet things recede (-0.08)');
    expect(b).not.toContain('0.20');
  });

  it('treats a sub-cent offset as no adjustment', () => {
    expect(body({ ...BASE, salienceOffsets: { ...ZERO, wA: 0.001 } }, 'offsets')).toBe(
      'No adjustments from the preset.',
    );
  });

  it('names every term in fixed order and never prints raw weight names', () => {
    const b = body({ ...BASE, salienceOffsets: BUILT_IN_PRESETS.markets }, 'offsets');
    expect(b).toContain('surprises');
    expect(b).toContain('fast-changing things');
    expect(b.indexOf('surprises')).toBeLessThan(b.indexOf('fast-changing things'));
    const all = body(
      {
        ...BASE,
        salienceOffsets: { wD: 0.01, wH: 0.02, wA: 0.03, wV: 0.04, wF: 0.05, wN: 0.06, wQ: 0.07 },
      },
      'offsets',
    );
    for (const phrase of [
      'surprises',
      'upcoming deadlines',
      'things you can act on',
      'fast-changing things',
      'things you often open',
      'new things',
      'quiet things recede',
    ]) {
      expect(all).toContain(`more ${phrase}`);
    }
    expect(all).not.toMatch(/\bw[DHAVFNQ]\b/);
  });
});

describe('describeTuningProfile — intake', () => {
  it('mentions the half-life and the drop cap', () => {
    const b = body(BASE, 'intake');
    expect(b).toContain('Stories fade after about 72 hours');
    expect(b).toContain('Show up to 5 items per list');
    expect(body(withIntake({ dropCap: 'all', halfLifeHours: 24 }), 'intake')).toContain(
      'Show every item',
    );
    expect(body(withIntake({ halfLifeHours: 24 }), 'intake')).toContain('about 24 hours');
  });

  it('summarises gated sources as a count and never prints their ids', () => {
    const gated = (ids: readonly string[], enabled = true): TuningProfile =>
      withIntake({
        intentionalGate: { enabled, gatedSourceIds: ids, releaseCondition: 'focus_block_end' },
      });
    expect(body(gated(['src-secret-1']), 'intake')).toContain('1 source paused');
    const two = gated(['src-secret-1', 'src-secret-2']);
    expect(body(two, 'intake')).toContain('2 sources paused');
    expect(JSON.stringify(describeTuningProfile(two))).not.toContain('src-secret');
    // Faucets close sources with the mindful gate off: they are still paused (05-26).
    expect(body(gated(['src-secret-1'], false), 'intake')).toContain('1 source paused');
    expect(body(gated([]), 'intake')).not.toContain('paused');
  });
});

describe('describeTuningProfile — optional cards', () => {
  it('adds a privacy card when the privacy curtain is on', () => {
    expect(card(BASE, 'privacy')).toBeUndefined();
    const p = card(withAttention({ privacyCurtainActive: true }), 'privacy');
    expect(p?.body.length).toBeGreaterThan(0);
  });

  it('adds a schedule card listing every window label with its hours', () => {
    expect(card(BASE, 'schedule')).toBeUndefined();
    const profile: TuningProfile = {
      ...BASE,
      schedule: [
        { id: 's1', label: 'Morning focus', startHourLocal: 6, endHourLocal: 9, presetId: 'focus' },
        {
          id: 's2',
          label: 'Wind down',
          startHourLocal: 21,
          endHourLocal: 23,
          presetId: 'essential',
        },
      ],
    };
    const b = body(profile, 'schedule');
    expect(b).toContain('Morning focus');
    expect(b).toContain('06:00–09:00');
    expect(b).toContain('Wind down');
    expect(b).toContain('21:00–23:00');
    expect(b).not.toContain('s1');
    const ids = describeTuningProfile({
      ...profile,
      attention: { ...BASE.attention, privacyCurtainActive: true },
    }).cards.map((c) => c.id);
    expect(ids.slice(-2)).toEqual(['schedule', 'privacy']);
  });
});

describe('describeTuningProfile — purity', () => {
  it('returns identical output for the same profile (property)', () => {
    const offsetArb = fc.double({ min: -1, max: 1, noNaN: true });
    fc.assert(
      fc.property(
        fc.record({
          wD: offsetArb,
          wH: offsetArb,
          wA: offsetArb,
          wV: offsetArb,
          wF: offsetArb,
          wN: offsetArb,
          wQ: offsetArb,
        }),
        fc.constantFrom<TuningPresetId>(
          'orient',
          'focus',
          'markets',
          'culture',
          'essential',
          'custom',
        ),
        (salienceOffsets, activePreset) => {
          const p: TuningProfile = { ...BASE, salienceOffsets, activePreset };
          expect(describeTuningProfile(p)).toEqual(describeTuningProfile(p));
          const b = body(p, 'offsets');
          // Printed magnitudes never exceed the ±0.08 clamp.
          for (const m of b.matchAll(/[+-](\d\.\d{2})/g)) {
            expect(Number(m[1])).toBeLessThanOrEqual(0.08);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
