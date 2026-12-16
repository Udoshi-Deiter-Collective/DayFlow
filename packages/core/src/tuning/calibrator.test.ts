import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildVerdictCorpus,
  type HeroVerdict,
  VERDICT_CORPUS_SEED,
  type VerdictCorpus,
} from '../__fixtures__/verdicts.js';
import type { WidgetScoringInput } from '../salience/types.js';
import { V1_GLOBAL_WEIGHTS } from '../salience/types.js';
import { fixedClock, seededRng } from '../time/clock.js';
import { createUlidFactory } from '../time/ulid.js';
import {
  CALIBRATION_STEP,
  type CalibrationInput,
  heroPrecisionOnReplay,
  MAX_STEP_NUDGE,
  MIN_DAYS,
  MIN_HERO_VERDICTS,
  MIN_PRECISION_GAIN,
  proposeCalibration,
} from './calibrator.js';
import type { LockableKnobKey, SalienceWeightOffsets, TuningProfile } from './types.js';

const ZERO_OFFSETS: SalienceWeightOffsets = { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 };

/** A minimal custom-preset profile with the given locked knobs. */
const profileWith = (lockedKnobs: readonly LockableKnobKey[] = []): TuningProfile => ({
  schemaVersion: 1,
  profileId: 'p-cal',
  disclosureLevel: 'L2',
  activePreset: 'custom',
  salienceOffsets: ZERO_OFFSETS,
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
  lockedKnobs,
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const makeInput = (
  corpus: VerdictCorpus,
  over: Partial<CalibrationInput> = {},
): CalibrationInput => ({
  profile: profileWith(),
  base: V1_GLOBAL_WEIGHTS,
  corpus,
  rng: seededRng(1),
  mint: createUlidFactory(fixedClock(1_700_000_000_000), seededRng(2)),
  ...over,
});

/**
 * A corpus where the deviation-hero is ALWAYS the labeled 👍 hero, so raising the Deviation weight
 * (wD) measurably improves hero precision — the calibrator should find a real gain.
 */
const buildImprovableCorpus = (): VerdictCorpus => {
  const boardByDay: WidgetScoringInput[][] = [];
  const verdicts: HeroVerdict[] = [];
  const days = 16;
  for (let d = 0; d < days; d++) {
    const board: WidgetScoringInput[] = [];
    // "hi-dev" has the maximum Deviation but, under the base weights, loses the hero slot to
    // "hi-other" (which leads by only ~0.008 on the non-deviation terms). A small +wD nudge — the
    // very first bounded coordinate-search step — flips the hero to hi-dev, so hero precision jumps
    // from 0 to 1. The gap is deliberately well under one 0.01 step so a <=0.03 single-term nudge
    // closes it, keeping the accepted offset within the per-term <=0.03 and cumulative <=0.08 bounds.
    board.push({
      widgetId: 'hi-dev',
      components: { D: 1.0, H: 0.3, A: 0.3, V: 0.3, F: 0.3, N: 0.3, Q: 0.1 },
      pinned: false,
      muted: false,
      deviationSigma: 1.5,
    });
    board.push({
      widgetId: 'hi-other',
      components: { D: 0.0, H: 0.74, A: 0.74, V: 0.74, F: 0.74, N: 0.74, Q: 0.1 },
      pinned: false,
      muted: false,
      deviationSigma: 1.0,
    });
    for (let i = 0; i < 4; i++) {
      board.push({
        widgetId: `filler-${d}-${i}`,
        components: { D: 0.1, H: 0.1, A: 0.1, V: 0.1, F: 0.1, N: 0.1, Q: 0.5 },
        pinned: false,
        muted: false,
        deviationSigma: 0.5,
      });
    }
    boardByDay.push(board);
    // The user always wanted the high-deviation widget as hero: 👍 only when it's chosen.
    verdicts.push({ dayIndex: d, heroWidgetId: 'hi-dev', thumb: 'up' });
  }
  return { boardByDay, verdicts, interactions: [] };
};

describe('calibrator constants', () => {
  it('exposes the plan-normative gate + search constants', () => {
    expect(MIN_DAYS).toBe(14);
    expect(MIN_HERO_VERDICTS).toBe(10);
    expect(MIN_PRECISION_GAIN).toBe(0.03);
    expect(CALIBRATION_STEP).toBe(0.01);
    expect(MAX_STEP_NUDGE).toBe(0.03);
  });
});

describe('proposeCalibration — data gate (D-08)', () => {
  it('returns null with fewer than 14 days of data', () => {
    const corpus = buildVerdictCorpus(VERDICT_CORPUS_SEED);
    const shortCorpus: VerdictCorpus = {
      ...corpus,
      boardByDay: corpus.boardByDay.slice(0, 10),
    };
    expect(proposeCalibration(makeInput(shortCorpus))).toBeNull();
  });

  it('returns null with fewer than 10 hero verdicts', () => {
    const corpus = buildVerdictCorpus(VERDICT_CORPUS_SEED);
    const fewVerdicts: VerdictCorpus = {
      ...corpus,
      verdicts: corpus.verdicts.slice(0, 5),
    };
    expect(proposeCalibration(makeInput(fewVerdicts))).toBeNull();
  });
});

describe('heroPrecisionOnReplay', () => {
  it('scores the deviation-hero corpus higher under a raised Deviation weight', () => {
    const corpus = buildImprovableCorpus();
    const base = V1_GLOBAL_WEIGHTS;
    const baseline = heroPrecisionOnReplay(base, ZERO_OFFSETS, corpus);
    const raised: SalienceWeightOffsets = { ...ZERO_OFFSETS, wD: 0.08 };
    const nudged = heroPrecisionOnReplay(base, raised, corpus);
    expect(nudged.precision).toBeGreaterThan(baseline.precision);
  });

  it('returns precision 0 for an empty-verdict corpus (verdicts.length === 0 branch)', () => {
    const corpus: VerdictCorpus = {
      boardByDay: [
        [
          {
            widgetId: 'w0',
            components: { D: 0.5, H: 0.5, A: 0.5, V: 0.5, F: 0.5, N: 0.5, Q: 0.1 },
            pinned: false,
            muted: false,
            deviationSigma: 1.0,
          },
        ],
      ],
      verdicts: [],
      interactions: [],
    };
    const metrics = heroPrecisionOnReplay(V1_GLOBAL_WEIGHTS, ZERO_OFFSETS, corpus);
    expect(metrics.precision).toBe(0);
    // No protected widgets → recall defaults to 1.
    expect(metrics.t0t1Recall).toBe(1);
  });

  it('ignores a day that carries no verdict (verdict === undefined branch)', () => {
    // Two board days, a verdict only on day 0 → day 1 contributes nothing to precision.
    const hiDev = {
      widgetId: 'hi-dev',
      components: { D: 1, H: 0.3, A: 0.3, V: 0.3, F: 0.3, N: 0.3, Q: 0.1 },
      pinned: false,
      muted: false,
      deviationSigma: 1.5,
    } as const;
    const corpus: VerdictCorpus = {
      boardByDay: [[hiDev], [hiDev]],
      verdicts: [{ dayIndex: 0, heroWidgetId: 'hi-dev', thumb: 'up' }],
      interactions: [],
    };
    const metrics = heroPrecisionOnReplay(V1_GLOBAL_WEIGHTS, ZERO_OFFSETS, corpus);
    // precision = correct(1) / verdicts(1) = 1; day 1 (no verdict) did not change the denominator.
    expect(metrics.precision).toBe(1);
  });

  it('counts a protected widget that is SHELVED as NOT visible (isVisible false branch)', () => {
    // A >2.5σ protected widget whose other components are so low it lands on the shelf. It is counted
    // in protectedTotal but NOT protectedVisible, so recall is below 1.
    const corpus: VerdictCorpus = {
      boardByDay: [
        [
          {
            widgetId: 'hero',
            components: { D: 0.9, H: 0.9, A: 0.9, V: 0.9, F: 0.9, N: 0.9, Q: 0 },
            pinned: false,
            muted: false,
            deviationSigma: 1.0,
          },
          {
            // Protected (>2.5σ) but muted with near-zero signal → shelved at the 0.16 ceiling.
            widgetId: 'buried',
            components: { D: 0, H: 0, A: 0, V: 0, F: 0, N: 0, Q: 1 },
            pinned: false,
            muted: true,
            deviationSigma: 3.2,
          },
        ],
      ],
      verdicts: [{ dayIndex: 0, heroWidgetId: 'hero', thumb: 'up' }],
      interactions: [],
    };
    const metrics = heroPrecisionOnReplay(V1_GLOBAL_WEIGHTS, ZERO_OFFSETS, corpus);
    // The protected 'buried' widget is shelved → not visible → recall < 1.
    expect(metrics.t0t1Recall).toBeLessThan(1);
  });
});

describe('proposeCalibration — accept criterion (>= +0.03 gain, zero T0/T1 regression)', () => {
  it('proposes a bounded offset when replay precision improves by >= +0.03', () => {
    const corpus = buildImprovableCorpus();
    const proposal = proposeCalibration(makeInput(corpus));
    expect(proposal).not.toBeNull();
    expect(proposal?.precisionAfter).toBeGreaterThanOrEqual(
      (proposal?.precisionBefore ?? 0) + MIN_PRECISION_GAIN - 1e-9,
    );
    expect(proposal?.actor).toBe('deterministic_calibrator');
    expect(typeof proposal?.id).toBe('string');
    expect(proposal?.reason.length).toBeGreaterThan(0);
  });

  it('returns null when no bounded candidate reaches the +0.03 gain (e.g. the fixture corpus)', () => {
    // The seeded fixture corpus has a weak, noisy signal: a +-0.08 bounded nudge should not reach
    // a +0.03 hero-precision gain, so the calibrator proposes nothing (conservative by design).
    const corpus = buildVerdictCorpus(VERDICT_CORPUS_SEED);
    expect(proposeCalibration(makeInput(corpus))).toBeNull();
  });
});

describe('proposeCalibration — bounds', () => {
  it('every proposed offset term is within +-0.08 cumulative', () => {
    const corpus = buildImprovableCorpus();
    const proposal = proposeCalibration(makeInput(corpus));
    expect(proposal).not.toBeNull();
    for (const v of Object.values(proposal?.offsetDelta ?? {})) {
      expect(Math.abs(v as number)).toBeLessThanOrEqual(0.08 + 1e-9);
    }
  });

  it('every proposed offset term respects the per-step <= +-0.03 nudge bound', () => {
    const corpus = buildImprovableCorpus();
    const proposal = proposeCalibration(makeInput(corpus));
    expect(proposal).not.toBeNull();
    for (const v of Object.values(proposal?.offsetDelta ?? {})) {
      expect(Math.abs(v as number)).toBeLessThanOrEqual(MAX_STEP_NUDGE + 1e-9);
    }
  });
});

describe('proposeCalibration — lockedKnob immunity (D-07, property)', () => {
  it('never proposes a salience-weight change when salienceOffsets is locked', () => {
    const corpus = buildImprovableCorpus();
    const locked = proposeCalibration(
      makeInput(corpus, { profile: profileWith(['salienceOffsets']) }),
    );
    expect(locked).toBeNull();
  });

  it('property: for ANY locked-knob set containing salienceOffsets, proposes no weight change', () => {
    const corpus = buildImprovableCorpus();
    const knobArb = fc.subarray<LockableKnobKey>([
      'salienceOffsets',
      'bandwidth',
      'density',
      'horizonLens',
      'chronotype',
    ]);
    fc.assert(
      fc.property(knobArb, (knobs) => {
        if (!knobs.includes('salienceOffsets')) {
          return true; // precondition: this property is about the salienceOffsets lock
        }
        const proposal = proposeCalibration(makeInput(corpus, { profile: profileWith(knobs) }));
        return proposal === null;
      }),
    );
  });
});

describe('proposeCalibration — anti-filter-bubble immunity (ENG-08, property)', () => {
  /**
   * A corpus whose chosen hero under base weights is a >2.5σ anomaly. Any candidate offset that
   * demoted the anomaly out of visibility must be rejected — the calibrator can never suppress a
   * >2.5σ / T1+ widget (reuse of affinityFloorApplies).
   */
  const buildAnomalyCorpus = (): VerdictCorpus => {
    const boardByDay: WidgetScoringInput[][] = [];
    const verdicts: HeroVerdict[] = [];
    for (let d = 0; d < 16; d++) {
      const board: WidgetScoringInput[] = [
        {
          widgetId: 'anomaly',
          components: { D: 0.3, H: 0.3, A: 0.3, V: 0.3, F: 0.0, N: 0.3, Q: 0.2 },
          pinned: false,
          muted: false,
          deviationSigma: 3.2, // > 2.5σ — anti-filter-bubble protected
        },
        {
          widgetId: 'ordinary',
          components: { D: 0.6, H: 0.6, A: 0.6, V: 0.6, F: 0.6, N: 0.6, Q: 0.1 },
          pinned: false,
          muted: false,
          deviationSigma: 1.0,
        },
      ];
      boardByDay.push(board);
      verdicts.push({ dayIndex: d, heroWidgetId: 'ordinary', thumb: 'up' });
    }
    return { boardByDay, verdicts, interactions: [] };
  };

  it('t0t1Recall never regresses in an accepted proposal (anomaly stays visible)', () => {
    const corpus = buildAnomalyCorpus();
    const base = V1_GLOBAL_WEIGHTS;
    const baseline = heroPrecisionOnReplay(base, ZERO_OFFSETS, corpus);
    const proposal = proposeCalibration(makeInput(corpus));
    if (proposal !== null) {
      const after = heroPrecisionOnReplay(
        base,
        { ...ZERO_OFFSETS, ...proposal.offsetDelta },
        corpus,
      );
      expect(after.t0t1Recall).toBeGreaterThanOrEqual(baseline.t0t1Recall - 1e-9);
    } else {
      // Rejecting outright (proposing nothing) is a valid way to honor the floor.
      expect(proposal).toBeNull();
    }
  });

  it('property: an accepted proposal never drops t0/t1/>2.5sigma recall below baseline', () => {
    const corpus = buildAnomalyCorpus();
    const base = V1_GLOBAL_WEIGHTS;
    const baseline = heroPrecisionOnReplay(base, ZERO_OFFSETS, corpus);
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 50 }), (seed) => {
        const proposal = proposeCalibration(makeInput(corpus, { rng: seededRng(seed) }));
        if (proposal === null) {
          return true;
        }
        const after = heroPrecisionOnReplay(
          base,
          { ...ZERO_OFFSETS, ...proposal.offsetDelta },
          corpus,
        );
        return after.t0t1Recall >= baseline.t0t1Recall - 1e-9;
      }),
    );
  });
});

describe('proposeCalibration — determinism', () => {
  it('yields the SAME proposal for the same corpus + profile + seed twice', () => {
    const corpus = buildImprovableCorpus();
    const a = proposeCalibration(makeInput(corpus));
    const b = proposeCalibration(makeInput(corpus));
    // ids differ only if entropy is consumed differently; with identical mint factories they match.
    expect(a?.offsetDelta).toEqual(b?.offsetDelta);
    expect(a?.precisionBefore).toBe(b?.precisionBefore);
    expect(a?.precisionAfter).toBe(b?.precisionAfter);
  });

  it('does not depend on the injected rng for the search RESULT (rng is API symmetry only)', () => {
    const corpus = buildImprovableCorpus();
    const a = proposeCalibration(makeInput(corpus, { rng: seededRng(7) }));
    const b = proposeCalibration(makeInput(corpus, { rng: seededRng(999) }));
    expect(a?.offsetDelta).toEqual(b?.offsetDelta);
  });
});
