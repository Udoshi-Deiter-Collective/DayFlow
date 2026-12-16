/**
 * Deterministic labeled verdict corpus — the local replay history the 04-05 Loop-1 calibrator
 * (Task 3) scores candidate weight offsets against. Per the resolved open question 3, Phase 4 ships
 * the calibrator's LOGIC and v3 persistence against THIS fixture, not a live verdict feed (the live
 * feed and the `pnpm test:replay` CI gate are Phase 6).
 *
 * The corpus is a ≥ 14-day, ≥ 10-verdict synthetic history:
 *   - `boardByDay[d]` is the scored board the user saw on day `d` (a seeded 60-widget board, lightly
 *     perturbed per day so the hero can change).
 *   - `verdicts[i]` is a hero 👍/👎 the user gave on some day — the LABELS precision is measured
 *     against. The labels are correlated with the day's top-by-Deviation widget so a weight nudge
 *     that raises Deviation measurably improves hero precision (gives the calibrator a real signal).
 *   - `interactions[i]` is the dwell/expand/dismiss stream the Affinity EWMA folds.
 *
 * Fully deterministic from `seed` via `seededRng`: no ambient entropy and no ambient clock (the
 * core-purity gate and the plan's acceptance greps enforce this). The same seed always yields a
 * deep-equal corpus.
 */

import type { WidgetScoringInput } from '../salience/types.js';
import { seededRng } from '../time/clock.js';
import type { InteractionEvent, InteractionKind } from '../tuning/affinity.js';

/** The fixed seed so every test and the Phase-6 wiring agree on one canonical corpus. */
export const VERDICT_CORPUS_SEED = 0xbeef;

/** Days of synthetic history — ≥ 14 (plan §6.1 #2 gate). */
const CORPUS_DAYS = 18;

/** Widgets per daily board. */
const BOARD_SIZE = 20;

const DAY_MS = 86_400_000;
const BASE_EPOCH = 1_700_000_000_000;

/** One hero verdict the user gave on a given day. */
export interface HeroVerdict {
  readonly dayIndex: number;
  readonly heroWidgetId: string;
  readonly thumb: 'up' | 'down';
}

/** What `buildVerdictCorpus` returns — the labeled local replay history + its interaction stream. */
export interface VerdictCorpus {
  readonly verdicts: readonly HeroVerdict[];
  readonly interactions: readonly InteractionEvent[];
  readonly boardByDay: readonly (readonly WidgetScoringInput[])[];
}

const widgetId = (i: number): string => `v${i.toString().padStart(2, '0')}`;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * Build one day's board. Components are drawn in the fixed order D,H,A,V,F,N,Q so the draw sequence
 * is reproducible. Deviation is given a modest spread so the top-by-Deviation widget is well-defined
 * and a +Deviation weight nudge can measurably reorder the hero.
 */
const buildDayBoard = (rng: { readonly next: () => number }): readonly WidgetScoringInput[] => {
  const board: WidgetScoringInput[] = [];
  for (let i = 0; i < BOARD_SIZE; i++) {
    const D = rng.next();
    const H = rng.next();
    const A = rng.next();
    const V = rng.next();
    const F = rng.next();
    const N = rng.next();
    const Q = rng.next();
    const sigmaDraw = rng.next();
    board.push({
      widgetId: widgetId(i),
      components: {
        D: clamp01(D),
        H: clamp01(H),
        A: clamp01(A),
        V: clamp01(V),
        F: clamp01(F),
        N: clamp01(N),
        Q: clamp01(Q),
      },
      pinned: false,
      muted: false,
      deviationSigma: sigmaDraw * 2, // calm band [0, 2) — no anomalies in the baseline corpus
    });
  }
  return board;
};

/** The widget with the highest Deviation component on a board — the "right" hero the labels prefer. */
const topByDeviation = (board: readonly WidgetScoringInput[]): WidgetScoringInput => {
  let best = board[0] as WidgetScoringInput;
  for (const w of board) {
    if (w.components.D > best.components.D) {
      best = w;
    }
  }
  return best;
};

const INTERACTION_KINDS: readonly InteractionKind[] = [
  'dwell',
  'expand',
  'deeplink',
  'save',
  'hero_up',
  'dismiss',
  'snooze',
  'hero_down',
];

/**
 * Build the deterministic ≥14-day labeled corpus. Each day:
 *   - draws a board,
 *   - labels a hero verdict: 👍 when the day's heuristically-correct hero (top-by-Deviation) would be
 *     chosen, with seeded noise so the corpus is neither all-up nor all-down (a real precision signal),
 *   - emits a handful of interaction events for the Affinity fold.
 */
export const buildVerdictCorpus = (seed: number): VerdictCorpus => {
  const rng = seededRng(seed);
  const boardByDay: (readonly WidgetScoringInput[])[] = [];
  const verdicts: HeroVerdict[] = [];
  const interactions: InteractionEvent[] = [];

  for (let day = 0; day < CORPUS_DAYS; day++) {
    const board = buildDayBoard(rng);
    boardByDay.push(board);

    const hero = topByDeviation(board);
    // Correlate the label with the deviation-hero, with ~25% seeded flip so precision < 1 and the
    // calibrator has room to improve. Deterministic: the flip draw comes from the same Rng stream.
    const flip = rng.next() < 0.25;
    const thumb: 'up' | 'down' = flip ? 'down' : 'up';
    verdicts.push({ dayIndex: day, heroWidgetId: hero.widgetId, thumb });

    // A small, deterministic interaction stream per day.
    const eventCount = 1 + Math.floor(rng.next() * 3); // 1..3 events/day
    for (let k = 0; k < eventCount; k++) {
      const kind = INTERACTION_KINDS[
        Math.floor(rng.next() * INTERACTION_KINDS.length)
      ] as InteractionKind;
      const targetIdx = Math.floor(rng.next() * BOARD_SIZE);
      const atMs = BASE_EPOCH + day * DAY_MS + k * 3_600_000;
      interactions.push({
        widgetId: widgetId(targetIdx),
        kind,
        atMs,
        ...(kind === 'dwell' ? { dwellMs: 500 + Math.floor(rng.next() * 2000) } : {}),
      });
    }
  }

  return { verdicts, interactions, boardByDay };
};
