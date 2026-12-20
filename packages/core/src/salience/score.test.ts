import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BOARD_60_SEED, buildBoard60 } from '../__fixtures__/board-60.js';
import { scoreBoard, scoreWidget } from './score.js';
import type { SalienceProfile, WidgetScoringInput } from './types.js';
import { OVERRIDES, SALIENCE_TERM_ORDER, V1_GLOBAL_WEIGHTS } from './types.js';

/** A seven-term component vector arbitrary with every value in [0,1] (no NaN). */
const componentArb = fc.record({
  D: fc.float({ min: 0, max: 1, noNaN: true }),
  H: fc.float({ min: 0, max: 1, noNaN: true }),
  A: fc.float({ min: 0, max: 1, noNaN: true }),
  V: fc.float({ min: 0, max: 1, noNaN: true }),
  F: fc.float({ min: 0, max: 1, noNaN: true }),
  N: fc.float({ min: 0, max: 1, noNaN: true }),
  Q: fc.float({ min: 0, max: 1, noNaN: true }),
});

/** A scoring input with NO override flags/anomaly triggers (plain scoring path). */
const plainInputArb = (id: string) =>
  componentArb.map(
    (components): WidgetScoringInput => ({
      widgetId: id,
      components,
      pinned: false,
      muted: false,
      deviationSigma: 0,
    }),
  );

const profile: SalienceProfile = V1_GLOBAL_WEIGHTS;

/** The canonical injected epoch-ms every engine test uses as `now`. */
const NOW = 1_700_000_000_000;

/** Recompute the signed pre-clamp raw locally in the FIXED order (D,H,A,V,F,N,−Q). */
const localRaw = (input: WidgetScoringInput, p: SalienceProfile): number => {
  const c = input.components;
  const cD = p.wD * c.D;
  const cH = p.wH * c.H;
  const cA = p.wA * c.A;
  const cV = p.wV * c.V;
  const cF = p.wF * c.F;
  const cN = p.wN * c.N;
  const cQ = -(p.wQ * c.Q);
  return cD + cH + cA + cV + cF + cN + cQ;
};

describe('scoreWidget — seven-term decomposition', () => {
  it('builds the decomposition in SALIENCE_TERM_ORDER', () => {
    const input: WidgetScoringInput = {
      widgetId: 'w1',
      components: { D: 0.5, H: 0.5, A: 0.5, V: 0.5, F: 0.5, N: 0.5, Q: 0.5 },
      pinned: false,
      muted: false,
      deviationSigma: 0,
    };
    const result = scoreWidget(input, profile);
    expect(result.decomposition.map((d) => d.term)).toEqual([...SALIENCE_TERM_ORDER]);
  });

  it('Q is the only negative contribution; its contribution is -wQ*Q', () => {
    const input: WidgetScoringInput = {
      widgetId: 'w1',
      components: { D: 1, H: 1, A: 1, V: 1, F: 1, N: 1, Q: 1 },
      pinned: false,
      muted: false,
      deviationSigma: 0,
    };
    const result = scoreWidget(input, profile);
    const q = result.decomposition.find((d) => d.term === 'Q');
    expect(q?.contribution).toBeCloseTo(-profile.wQ, 12);
    for (const d of result.decomposition) {
      if (d.term !== 'Q') {
        expect(d.contribution).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('decomposition sums to the PRE-CLAMP raw within 1e-9 (DF-002, property)', () => {
    fc.assert(
      fc.property(plainInputArb('wX'), (input) => {
        const result = scoreWidget(input, profile);
        const sum = result.decomposition.reduce((acc, d) => acc + d.contribution, 0);
        const raw = localRaw(input, profile);
        return Math.abs(sum - raw) < 1e-9;
      }),
    );
  });

  it('clamps the final score into [0,1] for every fixture widget', () => {
    const board = buildBoard60(BOARD_60_SEED);
    for (const input of board) {
      const result = scoreWidget(input, profile);
      expect(result.score).toBeGreaterThanOrEqual(0);
      expect(result.score).toBeLessThanOrEqual(1);
    }
  });

  it('all components 0 (incl. Q) scores exactly 0', () => {
    const input: WidgetScoringInput = {
      widgetId: 'w0',
      components: { D: 0, H: 0, A: 0, V: 0, F: 0, N: 0, Q: 0 },
      pinned: false,
      muted: false,
      deviationSigma: 0,
    };
    expect(scoreWidget(input, profile).score).toBe(0);
  });

  it('D=H=A=V=F=N=1, Q=0 clamps to 1 (sum of positive weights exceeds 1)', () => {
    const input: WidgetScoringInput = {
      widgetId: 'w1',
      components: { D: 1, H: 1, A: 1, V: 1, F: 1, N: 1, Q: 0 },
      pinned: false,
      muted: false,
      deviationSigma: 0,
    };
    expect(scoreWidget(input, profile).score).toBe(1);
  });

  it('is a pure function — same input twice yields deep-equal output (ENG-06 precondition)', () => {
    fc.assert(
      fc.property(plainInputArb('wPure'), (input) => {
        const a = scoreWidget(input, profile);
        const b = scoreWidget(input, profile);
        expect(a).toEqual(b);
      }),
    );
  });

  it('classifies tier from the clamped score band (hero >= 0.82 ... shelved < 0.16)', () => {
    const atHero: WidgetScoringInput = {
      widgetId: 'wHero',
      components: { D: 1, H: 1, A: 1, V: 1, F: 1, N: 1, Q: 0 },
      pinned: false,
      muted: false,
      deviationSigma: 0,
    };
    expect(scoreWidget(atHero, profile).tier).toBe('hero');

    const atShelf: WidgetScoringInput = {
      widgetId: 'wShelf',
      components: { D: 0, H: 0, A: 0, V: 0, F: 0, N: 0, Q: 0 },
      pinned: false,
      muted: false,
      deviationSigma: 0,
    };
    expect(scoreWidget(atShelf, profile).tier).toBe('shelved');
  });
});

describe('scoreBoard — deterministic ordering', () => {
  it('sorts by score DESC, tiebroken by widgetId.localeCompare (stable, no rng)', () => {
    const board = buildBoard60(BOARD_60_SEED);
    const scored = scoreBoard(board, profile, NOW);
    for (let i = 1; i < scored.length; i++) {
      const prev = scored[i - 1];
      const cur = scored[i];
      if (prev === undefined || cur === undefined) {
        throw new Error('unexpected sparse array');
      }
      // Either strictly higher score, or equal score with ascending widgetId.
      const ordered =
        prev.score > cur.score ||
        (prev.score === cur.score && prev.widgetId.localeCompare(cur.widgetId) <= 0);
      expect(ordered).toBe(true);
    }
  });

  it('ties break on widgetId ascending (constructed equal-score inputs)', () => {
    // Three widgets with identical components -> identical score; ids reversed on input.
    const sameComponents = { D: 0.5, H: 0.5, A: 0.5, V: 0.5, F: 0.5, N: 0.5, Q: 0.5 } as const;
    const inputs: readonly WidgetScoringInput[] = ['wC', 'wA', 'wB'].map((widgetId) => ({
      widgetId,
      components: sameComponents,
      pinned: false,
      muted: false,
      deviationSigma: 0,
    }));
    const scored = scoreBoard(inputs, profile, NOW);
    expect(scored.map((s) => s.widgetId)).toEqual(['wA', 'wB', 'wC']);
  });

  it('is pure — same board twice yields deep-equal results', () => {
    const board = buildBoard60(BOARD_60_SEED);
    expect(scoreBoard(board, profile, NOW)).toEqual(scoreBoard(board, profile, NOW));
  });
});

describe('scoreBoard — ENG-07 overrides composed', () => {
  /** A high-scoring input (would be hero) with no override flags set. */
  const hot = (id: string): WidgetScoringInput => ({
    widgetId: id,
    components: { D: 1, H: 1, A: 1, V: 1, F: 1, N: 1, Q: 0 },
    pinned: false,
    muted: false,
    deviationSigma: 0,
  });

  /** A low-scoring input (would shelve) with no override flags set. */
  const cold = (id: string): WidgetScoringInput => ({
    widgetId: id,
    components: { D: 0, H: 0, A: 0, V: 0, F: 0, N: 0, Q: 0 },
    pinned: false,
    muted: false,
    deviationSigma: 0,
  });

  const byId = (scored: readonly { widgetId: string }[], id: string): number =>
    scored.findIndex((s) => s.widgetId === id);

  it('Test 1: an active snooze zeroes a would-be hero and drops it below a scored peer', () => {
    // wSnooze would be the hero (raw score 1); wPeer is a mid-scoring, un-overridden widget. After
    // the snooze zeroes wSnooze, wPeer (score > 0) must outrank it and take the top slot.
    const peer: WidgetScoringInput = {
      widgetId: 'wPeer',
      components: { D: 0.6, H: 0.6, A: 0.6, V: 0.6, F: 0.6, N: 0.6, Q: 0 },
      pinned: false,
      muted: false,
      deviationSigma: 0,
    };
    const inputs: readonly WidgetScoringInput[] = [
      { ...hot('wSnooze'), snoozedUntil: NOW + 1000 },
      peer,
    ];
    const scored = scoreBoard(inputs, profile, NOW);
    const snoozed = scored.find((s) => s.widgetId === 'wSnooze');
    expect(snoozed?.score).toBe(0);
    expect(snoozed?.tier).toBe('shelved');
    // The snoozed widget (raw score would be highest) is NOT first — the scored peer outranks it.
    expect(scored[0]?.widgetId).toBe('wPeer');
  });

  it('Test 2: an expired snooze is NOT zeroed — the override does not apply once expired', () => {
    const inputs: readonly WidgetScoringInput[] = [{ ...hot('wSnooze'), snoozedUntil: NOW - 1000 }];
    const [scored] = scoreBoard(inputs, profile, NOW);
    // Same as the un-snoozed score (would be hero / score 1).
    expect(scored?.score).toBe(scoreWidget(hot('wSnooze'), profile).score);
    expect(scored?.score).toBeGreaterThan(OVERRIDES.SHELF_CEILING);
  });

  it('Test 3: a muted widget (no T0) is capped at the shelf ceiling (lowest visible tier)', () => {
    // A would-be hero muted → score min(1, 0.16) = SHELF_CEILING. The ceiling value (0.16) IS the
    // compact floor in TIER_SPECS, so the re-classified tier is `compact` — the lowest VISIBLE tier,
    // pinned exactly to the shelf line. (The board solver can still shelve it below the fold; the
    // scorer's job is only to cap the score at the ceiling, proven here.)
    const inputs: readonly WidgetScoringInput[] = [{ ...hot('wMute'), muted: true }];
    const [scored] = scoreBoard(inputs, profile, NOW);
    expect(scored?.score).toBe(OVERRIDES.SHELF_CEILING);
    expect(scored?.tier).toBe('compact');
  });

  it('Test 4: a muted widget with a T0 alert is NOT capped (critical carve-out)', () => {
    const base = hot('wMuteT0');
    const inputs: readonly WidgetScoringInput[] = [{ ...base, muted: true, alertTier: 'T0' }];
    const [scored] = scoreBoard(inputs, profile, NOW);
    // Un-muted baseline score (T0-attached input scores identically — mute does not cap it).
    const unmuted = scoreWidget({ ...base, alertTier: 'T0' }, profile).score;
    expect(scored?.score).toBe(unmuted);
  });

  it('Test 5: a pinned widget whose raw score is below the floor is lifted and re-tiered', () => {
    const inputs: readonly WidgetScoringInput[] = [{ ...cold('wPin'), pinned: true }];
    const [scored] = scoreBoard(inputs, profile, NOW);
    // Default pinnedTier is compact → PIN_FLOOR.compact (0.16).
    expect(scored?.score).toBeGreaterThanOrEqual(OVERRIDES.PIN_FLOOR.compact);
    expect(scored?.tier).toBe('compact');
  });

  it('Test 6: tier reflects the OVERRIDDEN score, not the base score', () => {
    // A would-be hero (base tier 'hero'), muted → capped to the ceiling → re-tiered from the
    // OVERRIDDEN score (0.16 = compact floor), NOT the base hero tier. The point is the tier moved
    // from hero all the way down to the ceiling band because of the override.
    const inputs: readonly WidgetScoringInput[] = [{ ...hot('wReclass'), muted: true }];
    const [scored] = scoreBoard(inputs, profile, NOW);
    const baseTier = scoreWidget(hot('wReclass'), profile).tier;
    expect(baseTier).toBe('hero'); // guard: the base really would have been hero
    expect(scored?.score).toBe(OVERRIDES.SHELF_CEILING);
    expect(scored?.tier).toBe('compact');
    expect(scored?.tier).not.toBe(baseTier); // re-classified from the overridden score
  });

  it('Test 7: a board with zero overrides is unchanged (parity guard — overrides a no-op)', () => {
    // Rebuild each fixture widget with all override fields stripped (no pin/mute/snooze), so the
    // composed scoreBoard path has nothing to override and must match the bare scorer exactly.
    const noOverride: readonly WidgetScoringInput[] = buildBoard60(BOARD_60_SEED).map((w) => ({
      widgetId: w.widgetId,
      components: w.components,
      pinned: false,
      muted: false,
      deviationSigma: w.deviationSigma,
      ...(w.alertTier !== undefined ? { alertTier: w.alertTier } : {}),
    }));
    const scored = scoreBoard(noOverride, profile, NOW);
    // Every widget's composed score equals its plain scoreWidget score, and the order is unchanged.
    const expected = noOverride
      .map((w) => scoreWidget(w, profile))
      .sort((a, b) => b.score - a.score || a.widgetId.localeCompare(b.widgetId));
    expect(scored).toEqual(expected);
    // Sanity: the no-override widget is placed where the bare scorer would place it.
    expect(byId(scored, expected[0]?.widgetId ?? '')).toBe(0);
  });
});

describe('scoreBoard — overrideApplied marker (WR-02)', () => {
  const withScore = (id: string, level: number): WidgetScoringInput => ({
    widgetId: id,
    components: { D: level, H: level, A: level, V: level, F: level, N: level, Q: 0 },
    pinned: false,
    muted: false,
    deviationSigma: 0,
  });

  it('a snoozed would-be hero is shelved and marked snooze', () => {
    const [scored] = scoreBoard([{ ...withScore('w', 1), snoozedUntil: NOW + 1 }], profile, NOW);
    expect(scored?.score).toBe(0);
    expect(scored?.tier).toBe('shelved');
    expect(scored?.overrideApplied).toBe('snooze');
  });

  it('a muted widget capped by the ceiling is marked mute; one already below is not', () => {
    const [capped] = scoreBoard([{ ...withScore('w', 1), muted: true }], profile, NOW);
    expect(capped?.overrideApplied).toBe('mute');
    const [calm] = scoreBoard([{ ...withScore('w', 0.05), muted: true }], profile, NOW);
    expect(calm?.overrideApplied).toBeUndefined();
    expect(calm !== undefined && 'overrideApplied' in calm).toBe(false);
  });

  it('a pinned widget lifted by the floor is marked pin; one already above is not', () => {
    const [lifted] = scoreBoard([{ ...withScore('w', 0), pinned: true }], profile, NOW);
    expect(lifted?.overrideApplied).toBe('pin');
    const [high] = scoreBoard([{ ...withScore('w', 1), pinned: true }], profile, NOW);
    expect(high !== undefined && 'overrideApplied' in high).toBe(false);
  });

  it('the decomposition still describes the pre-override raw score (WR-02)', () => {
    const input = { ...withScore('w', 1), muted: true };
    const [scored] = scoreBoard([input], profile, NOW);
    expect(scored?.decomposition).toEqual(scoreWidget(input, profile).decomposition);
  });
});

describe('scoreBoard — templateRank tiebreak (D-33)', () => {
  const tied = (id: string, templateRank?: number): WidgetScoringInput => ({
    widgetId: id,
    components: { D: 0.5, H: 0.5, A: 0.5, V: 0.5, F: 0.5, N: 0.5, Q: 0 },
    pinned: false,
    muted: false,
    deviationSigma: 0,
    ...(templateRank !== undefined ? { templateRank } : {}),
  });

  it('equal scores: templateRank 0 sorts before templateRank 3 regardless of widgetId', () => {
    const scored = scoreBoard([tied('a', 3), tied('z', 0)], profile, NOW);
    expect(scored.map((s) => s.widgetId)).toEqual(['z', 'a']);
  });

  it('equal scores: a widget with a templateRank sorts before one without', () => {
    const scored = scoreBoard([tied('a'), tied('z', 7)], profile, NOW);
    expect(scored.map((s) => s.widgetId)).toEqual(['z', 'a']);
    const reversed = scoreBoard([tied('z', 7), tied('a')], profile, NOW);
    expect(reversed.map((s) => s.widgetId)).toEqual(['z', 'a']);
  });

  it('equal scores without templateRank keep the widgetId order (unchanged behaviour)', () => {
    const scored = scoreBoard([tied('c'), tied('a'), tied('b')], profile, NOW);
    expect(scored.map((s) => s.widgetId)).toEqual(['a', 'b', 'c']);
  });

  it('equal scores and equal templateRank fall back to widgetId', () => {
    const scored = scoreBoard([tied('b', 1), tied('a', 1)], profile, NOW);
    expect(scored.map((s) => s.widgetId)).toEqual(['a', 'b']);
  });

  it('score still dominates templateRank', () => {
    const hi: WidgetScoringInput = {
      ...tied('hi', 9),
      components: { ...tied('x').components, D: 1 },
    };
    const scored = scoreBoard([tied('lo', 0), hi], profile, NOW);
    expect(scored.map((s) => s.widgetId)).toEqual(['hi', 'lo']);
  });

  it('templateRank is not carried onto the WidgetScore', () => {
    const [scored] = scoreBoard([tied('a', 2)], profile, NOW);
    expect(scored !== undefined && 'templateRank' in scored).toBe(false);
  });
});
