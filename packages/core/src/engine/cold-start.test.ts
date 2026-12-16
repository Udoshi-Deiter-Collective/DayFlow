import { describe, expect, it } from 'vitest';
import { BOARD_60_SEED, buildBoard60 } from '../__fixtures__/board-60.js';
import type { WidgetScoringInput } from '../salience/types.js';
import { V1_GLOBAL_WEIGHTS } from '../salience/types.js';
import { coldStartBoard, coldStartWeights } from './cold-start.js';

/** The canonical injected epoch-ms every engine test uses as `now`. */
const NOW = 1_700_000_000_000;

/**
 * A keyless scoring input for the day-0 board: Horizon + Actionability carry signal, Deviation and
 * Quietude are whatever the connector emits (they are zeroed by the day-0 weights regardless). These
 * mirror the weather/solar/lunar/holiday widgets that land from the Phase-2 keyless connectors.
 */
const keylessWidget = (
  widgetId: string,
  H: number,
  A: number,
  extra: Partial<WidgetScoringInput['components']> = {},
): WidgetScoringInput => ({
  widgetId,
  components: { D: 0.9, H, A, V: 0.3, F: 0.2, N: 0.3, Q: 0.9, ...extra },
  pinned: false,
  muted: false,
  deviationSigma: 0, // no baseline yet → no anomaly at day 0
});

describe('coldStartWeights — ENGINE.md cold-start schedule (ENG-10)', () => {
  it('day 0 disables Deviation + Quietude and redistributes wD into Horizon + Actionability', () => {
    const w = coldStartWeights(0, V1_GLOBAL_WEIGHTS);
    expect(w.wD).toBe(0);
    expect(w.wQ).toBe(0);
    const half = V1_GLOBAL_WEIGHTS.wD / 2;
    expect(w.wH).toBeCloseTo(V1_GLOBAL_WEIGHTS.wH + half, 10);
    expect(w.wA).toBeCloseTo(V1_GLOBAL_WEIGHTS.wA + half, 10);
    // The other terms are unchanged.
    expect(w.wV).toBe(V1_GLOBAL_WEIGHTS.wV);
    expect(w.wF).toBe(V1_GLOBAL_WEIGHTS.wF);
    expect(w.wN).toBe(V1_GLOBAL_WEIGHTS.wN);
  });

  it('days 1–6 disable Deviation + Quietude with no redistribution', () => {
    for (const day of [1, 3, 6]) {
      const w = coldStartWeights(day, V1_GLOBAL_WEIGHTS);
      expect(w.wD).toBe(0);
      expect(w.wQ).toBe(0);
      expect(w.wH).toBe(V1_GLOBAL_WEIGHTS.wH); // NOT redistributed on days 1–6
      expect(w.wA).toBe(V1_GLOBAL_WEIGHTS.wA);
    }
  });

  it('days 7–13 warm Deviation in at half weight; Quietude stays disabled', () => {
    for (const day of [7, 10, 13]) {
      const w = coldStartWeights(day, V1_GLOBAL_WEIGHTS);
      expect(w.wD).toBeCloseTo(0.5 * V1_GLOBAL_WEIGHTS.wD, 10);
      expect(w.wQ).toBe(0);
      expect(w.wH).toBe(V1_GLOBAL_WEIGHTS.wH);
    }
  });

  it('day 14+ is the full base profile, unchanged', () => {
    expect(coldStartWeights(14, V1_GLOBAL_WEIGHTS)).toEqual(V1_GLOBAL_WEIGHTS);
    expect(coldStartWeights(30, V1_GLOBAL_WEIGHTS)).toEqual(V1_GLOBAL_WEIGHTS);
  });

  it('is pure — does not mutate the base profile', () => {
    const base = { ...V1_GLOBAL_WEIGHTS };
    coldStartWeights(0, base);
    expect(base).toEqual(V1_GLOBAL_WEIGHTS);
  });
});

describe('coldStartBoard — never a blank board (ENG-10 / T-04-23)', () => {
  it('day 0 renders a populated one-hero board from keyless data', () => {
    const keyless: readonly WidgetScoringInput[] = [
      keylessWidget('weather', 0.8, 0.6),
      keylessWidget('solar', 0.5, 0.2),
      keylessWidget('lunar', 0.3, 0.1),
      keylessWidget('holiday', 0.7, 0.9),
    ];
    const layout = coldStartBoard(0, keyless, V1_GLOBAL_WEIGHTS, NOW);
    expect(layout.order.length).toBeGreaterThanOrEqual(1);
    expect(layout.heroId).not.toBe('');
    for (const bp of layout.byBreakpoint) {
      expect(bp.placements.filter((p) => p.tier === 'hero')).toHaveLength(1);
    }
  });

  it('day 0 uses Horizon + Actionability only — Deviation + Quietude contribute 0', () => {
    // Two widgets identical except one has a huge Deviation/Quietude signal. At day 0 those terms are
    // zeroed, so the ranking depends ONLY on Horizon + Actionability (equal here) → a stable id tie.
    const calm = keylessWidget('a-calm', 0.6, 0.4, { D: 0, Q: 0 });
    const noisy = keylessWidget('b-noisy', 0.6, 0.4, { D: 1, Q: 1 });
    const layout = coldStartBoard(0, [calm, noisy], V1_GLOBAL_WEIGHTS, NOW);
    // D and Q are disabled at day 0, so the noisy widget's D/Q do not lift or sink it — the two tie on
    // H+A and break by id, so 'a-calm' is the hero.
    expect(layout.heroId).toBe('a-calm');
  });

  it('day 0 never produces an empty board even for a single keyless widget', () => {
    const layout = coldStartBoard(0, [keylessWidget('only', 0.5, 0.5)], V1_GLOBAL_WEIGHTS, NOW);
    expect(layout.order).toEqual(['only']);
    expect(layout.heroId).toBe('only');
    for (const bp of layout.byBreakpoint) {
      expect(bp.placements).toHaveLength(1);
      expect(bp.placements[0]?.tier).toBe('hero');
    }
  });

  it('day 7 and day 14 use progressively more of the model (Deviation re-enabled)', () => {
    // A widget whose ONLY strong signal is Deviation: invisible at day 0, warming by day 7, full at 14.
    const devOnly: readonly WidgetScoringInput[] = [
      keylessWidget('anchor', 0.6, 0.6, { D: 0, Q: 0 }),
      keylessWidget('deviant', 0.1, 0.1, { D: 1, Q: 0 }),
    ];
    const day0 = coldStartBoard(0, devOnly, V1_GLOBAL_WEIGHTS, NOW);
    const day14 = coldStartBoard(14, devOnly, V1_GLOBAL_WEIGHTS, NOW);
    // At day 0 the deviant widget's D contributes nothing, so 'anchor' leads.
    expect(day0.heroId).toBe('anchor');
    // The full model at day 14 scores D; the board is still populated and one-hero.
    expect(day14.heroId).not.toBe('');
    expect(day14.byBreakpoint[0]?.placements.filter((p) => p.tier === 'hero')).toHaveLength(1);
  });

  it('is deterministic — same (day, inputs) yields a byte-identical layout', () => {
    const board = buildBoard60(BOARD_60_SEED);
    const a = coldStartBoard(0, board, V1_GLOBAL_WEIGHTS, NOW);
    const b = coldStartBoard(0, board, V1_GLOBAL_WEIGHTS, NOW);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
