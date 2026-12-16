/**
 * Hysteresis band (ENG-03 / ENGINE.md Stage 4 §2). A widget oscillating around a tier boundary must
 * NOT flap: promotion needs `S > threshold + δ`, demotion needs `S < threshold − δ`, with δ = 0.06.
 * Otherwise the widget keeps its current tier. Pure, deterministic, zero-dep — no clock, no entropy.
 *
 * `TIER_SPECS` (04-01) is the single source of truth for the five score bands, ordered highest-first.
 * `threshold` for a promotion into a higher tier is that higher tier's `minScore`; for a demotion out
 * of the current tier it is the current tier's own `minScore`.
 */

import type { TierSpec } from '../layout/types.js';
import type { SizeTier } from '../salience/types.js';

/** The hysteresis half-band width δ (ENGINE.md Stage 4 §2). */
export const HYSTERESIS_DELTA = 0.06;

/** Plain band classification: the first (highest) spec whose `minScore` the score meets. */
const bandTier = (score: number, specs: readonly TierSpec[]): SizeTier => {
  for (const spec of specs) {
    if (score >= spec.minScore) {
      return spec.tier;
    }
  }
  // specs' last row is shelved at minScore 0, so this is unreachable for a clamped score; the
  // explicit fallback keeps the function total.
  const last = specs[specs.length - 1];
  return last ? last.tier : 'shelved';
};

/** Rank index of a tier within `specs` (0 = highest/hero). */
const rankOf = (tier: SizeTier, specs: readonly TierSpec[]): number =>
  specs.findIndex((s) => s.tier === tier);

/**
 * Resolve the sticky tier for `score` given the widget's `currentTier`. With no current tier (cold
 * start) classify strictly by band. Otherwise apply the δ=0.06 band: a widget only promotes when its
 * score clears the target band's `minScore` by MORE than δ, and only demotes when it falls below its
 * current band's `minScore` by MORE than δ. A score inside the ±δ dead-band keeps the current tier.
 */
export const resolveTierWithHysteresis = (
  score: number,
  currentTier: SizeTier | undefined,
  specs: readonly TierSpec[],
): SizeTier => {
  const classified = bandTier(score, specs);
  if (currentTier === undefined) {
    return classified;
  }
  const currentRank = rankOf(currentTier, specs);
  const classifiedRank = rankOf(classified, specs);
  if (classifiedRank === currentRank) {
    return currentTier;
  }

  if (classifiedRank < currentRank) {
    // The band wants a PROMOTION (lower rank index = higher tier). Confirm the score clears the
    // next-higher tier's threshold by > δ; otherwise stay. Walk up one rank at a time so a widget
    // promotes only through bands it genuinely clears + δ.
    let target = currentRank;
    for (let r = currentRank - 1; r >= classifiedRank; r -= 1) {
      const spec = specs[r];
      if (spec && score > spec.minScore + HYSTERESIS_DELTA) {
        target = r;
      } else {
        break;
      }
    }
    const resolved = specs[target];
    return resolved ? resolved.tier : currentTier;
  }

  // The band wants a DEMOTION (higher rank index = lower tier). Confirm the score has fallen below
  // the current tier's threshold by > δ; otherwise stay. Walk down one rank at a time.
  let target = currentRank;
  for (let r = currentRank; r < classifiedRank; r += 1) {
    const spec = specs[r];
    if (spec && score < spec.minScore - HYSTERESIS_DELTA) {
      target = r + 1;
    } else {
      break;
    }
  }
  const resolved = specs[target];
  return resolved ? resolved.tier : currentTier;
};
