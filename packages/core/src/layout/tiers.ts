/**
 * Tier-band helpers for the Stage-5 solver (ENGINE.md Stage 5). `TIER_SPECS` (04-01) is the single
 * source of truth for the five score bands and their per-tier caps. Pure, zero-dep, deterministic.
 */

import type { SizeTier } from '../salience/types.js';
import type { TierSpec } from './types.js';

/**
 * Classify a clamped score into its size tier by band — the first (highest) spec whose `minScore`
 * the score meets wins (hero ≥ 0.82, primary ≥ 0.58, standard ≥ 0.34, compact ≥ 0.16, else shelved).
 * This is the band classification only; the solver forces index 0 to hero regardless (C1).
 */
export const classifyTier = (score: number, specs: readonly TierSpec[]): SizeTier => {
  for (const spec of specs) {
    if (score >= spec.minScore) {
      return spec.tier;
    }
  }
  const last = specs[specs.length - 1];
  return last ? last.tier : 'shelved';
};

/** The max widget count a tier may hold (`null` = unbounded, the shelved tier). */
export const tierCap = (tier: SizeTier, specs: readonly TierSpec[]): number | null => {
  const spec = specs.find((s) => s.tier === tier);
  return spec ? spec.maxCount : null;
};

/** Look up a tier's full spec (footprint + cap), or `undefined` if the tier is unknown. */
export const specForTier = (tier: SizeTier, specs: readonly TierSpec[]): TierSpec | undefined =>
  specs.find((s) => s.tier === tier);
