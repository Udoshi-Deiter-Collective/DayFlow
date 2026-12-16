/**
 * Synthetic "churn-storm" signal sequence — a run of board snapshots whose scores deliberately
 * oscillate across the four tier boundaries (0.82, 0.58, 0.34, 0.16) by ±0.05 every tick. It is the
 * adversarial input the damping test (04-04) uses to PROVE the engine holds steady: hysteresis
 * δ=0.06 must stop widgets flapping tiers, the move budget must clamp to ≤3 moves/hour, and the hero
 * must change at most once per 15 minutes despite the storm.
 *
 * Fully deterministic from `seed`: snapshot t+1 perturbs snapshot t by seeded jitter within ±0.05.
 * ALL entropy is `seededRng(seed)`; NO `Math.random`, NO `Date.now`.
 */

import type { WidgetScoringInput } from '../salience/types.js';
import { seededRng } from '../time/clock.js';
import { buildBoard60 } from './board-60.js';

/** The fixed default seed so the churn-storm is one canonical sequence across tests. */
export const CHURN_STORM_SEED = 0xc0ffee;

/** The four tier boundaries the storm parks components near, so every tick risks a tier flip. */
const TIER_BOUNDARIES = [0.82, 0.58, 0.34, 0.16] as const;

/** Maximum per-tick jitter — just wider than the δ=0.06 hysteresis band it is meant to defeat. */
const JITTER = 0.05;

/** Clamp to the [0,1] component domain. */
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Nearest tier boundary to `x`, so each widget oscillates around the edge most likely to flip. */
const nearestBoundary = (x: number): number => {
  let best: number = TIER_BOUNDARIES[0];
  let bestDist = Math.abs(x - best);
  for (const b of TIER_BOUNDARIES) {
    const dist = Math.abs(x - b);
    if (dist < bestDist) {
      best = b;
      bestDist = dist;
    }
  }
  return best;
};

/** Perturb one component: pull it toward its nearest tier boundary, then jitter within ±JITTER. */
const perturb = (value: number, rng: { readonly next: () => number }): number => {
  const anchor = nearestBoundary(value);
  const jitter = (rng.next() * 2 - 1) * JITTER; // [-JITTER, +JITTER)
  return clamp01(anchor + jitter);
};

/** Advance one widget's seven components by one storm tick, preserving every override field. */
const stepWidget = (
  w: WidgetScoringInput,
  rng: { readonly next: () => number },
): WidgetScoringInput => ({
  ...w,
  components: {
    D: perturb(w.components.D, rng),
    H: perturb(w.components.H, rng),
    A: perturb(w.components.A, rng),
    V: perturb(w.components.V, rng),
    F: perturb(w.components.F, rng),
    N: perturb(w.components.N, rng),
    Q: perturb(w.components.Q, rng),
  },
});

/**
 * Build a deterministic churn-storm of `ticks` board snapshots. Snapshot 0 is the seeded 60-widget
 * board; each later snapshot perturbs the previous one toward tier boundaries with ±0.05 seeded
 * jitter, so tiers teeter on the edge every tick. The same Rng threads through the whole run, so the
 * entire sequence is reproducible from one seed.
 */
export const buildChurnStorm = (
  seed: number,
  ticks: number,
): readonly (readonly WidgetScoringInput[])[] => {
  const rng = seededRng(seed);
  const sequence: (readonly WidgetScoringInput[])[] = [];
  let current = buildBoard60(seed);
  sequence.push(current);
  for (let t = 1; t < ticks; t += 1) {
    current = current.map((w) => stepWidget(w, rng));
    sequence.push(current);
  }
  return sequence;
};
