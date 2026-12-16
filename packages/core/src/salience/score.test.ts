import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BOARD_60_SEED, buildBoard60 } from '../__fixtures__/board-60.js';
import { scoreBoard, scoreWidget } from './score.js';
import type { SalienceProfile, WidgetScoringInput } from './types.js';
import { SALIENCE_TERM_ORDER, V1_GLOBAL_WEIGHTS } from './types.js';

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

  it('decomposition sums to the PRE-CLAMP raw within 1e-9 (WH-002, property)', () => {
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
    const scored = scoreBoard(board, profile);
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
    const scored = scoreBoard(inputs, profile);
    expect(scored.map((s) => s.widgetId)).toEqual(['wA', 'wB', 'wC']);
  });

  it('is pure — same board twice yields deep-equal results', () => {
    const board = buildBoard60(BOARD_60_SEED);
    expect(scoreBoard(board, profile)).toEqual(scoreBoard(board, profile));
  });
});
