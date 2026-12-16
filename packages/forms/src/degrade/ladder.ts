/**
 * The degradation ladder (FORM-04 / D-06).
 *
 * Every form declares how it degrades as the solver shrinks it; a form never renders below its
 * legible minimum. `ladder(formId, tier)` is a PURE, deterministic function — no ResizeObserver, no
 * DOM, no clock. Given a form and a size tier it returns the concrete step to render. The terminal
 * step (shelved tier) is always the LAST element of the form's ladder: the stat tile, which must be
 * legible at 2×1, EXCEPT `status-list`, whose terminal is `count-and-severity-dot` (DESIGN_SYSTEM.md
 * §"The degradation ladder", line 121).
 *
 * The LADDERS table below is copied verbatim from DESIGN_SYSTEM.md §"The degradation ladder".
 */

import type { FormId } from '../tree/form-ids.js';

/** The five size tiers the layout solver assigns, largest → smallest. */
export type SizeTier = 'hero' | 'primary' | 'standard' | 'compact' | 'shelved';

/** The ordered tiers, used to map a tier to a depth index into a ladder. */
export const SIZE_TIERS = ['hero', 'primary', 'standard', 'compact', 'shelved'] as const;

/**
 * Every concrete renderable step that can appear as a ladder rung. Includes `hero` — the hero form's
 * own top rung (LADDERS.hero = ['hero', 'stat-tile']); omitting it from this union would make the
 * verbatim LADDERS table fail to typecheck.
 */
export type LadderStep =
  | 'hero'
  | 'flow'
  | 'stacked-bar'
  | 'top3-status-list'
  | 'stat-tile'
  | 'baseline-band'
  | 'sparkband'
  | 'sparkline'
  | 'heat-grid'
  | 'row-of-7-cells'
  | 'horizon-strip'
  | 'next-event-countdown'
  | 'arc-meter'
  | 'bullet'
  | 'status-list'
  | 'count-and-severity-dot';

export const LADDERS: Record<FormId, readonly LadderStep[]> = {
  flow: ['flow', 'stacked-bar', 'top3-status-list', 'stat-tile'],
  'baseline-band': ['baseline-band', 'sparkband', 'sparkline', 'stat-tile'],
  'heat-grid': ['heat-grid', 'row-of-7-cells', 'stat-tile'],
  'horizon-strip': ['horizon-strip', 'next-event-countdown', 'stat-tile'],
  'arc-meter': ['arc-meter', 'bullet', 'stat-tile'],
  'status-list': ['status-list', 'count-and-severity-dot'],
  'stat-tile': ['stat-tile'],
  bullet: ['bullet', 'stat-tile'],
  sparkline: ['sparkline', 'stat-tile'],
  hero: ['hero', 'stat-tile'],
} as const;

// Hero tier renders the full form (index 0). Each smaller tier steps one rung down the ladder,
// clamped to the terminal step so a short ladder (e.g. stat-tile's single rung) degrades gracefully.
const TIER_DEPTH: Record<SizeTier, number> = {
  hero: 0,
  primary: 1,
  standard: 2,
  compact: 3,
  shelved: Number.POSITIVE_INFINITY, // always the terminal step, whatever the ladder length
};

/**
 * Select the concrete render step for `formId` at `tier`. Pure and total: the result is always a
 * member of `LADDERS[formId]`, clamped into range, with `shelved` pinned to the terminal step.
 */
export const ladder = (formId: FormId, tier: SizeTier): LadderStep => {
  const rungs = LADDERS[formId];
  const lastIndex = rungs.length - 1;
  const depth = TIER_DEPTH[tier];
  const index = Math.min(depth, lastIndex);
  // noUncheckedIndexedAccess: index is clamped to [0, lastIndex], so the rung is always defined.
  const step = rungs[index];
  if (step === undefined) {
    // Unreachable given the clamp above; satisfies the type and fails loudly if LADDERS is empty.
    throw new Error(`ladder: no rung for form ${formId} at tier ${tier}`);
  }
  return step;
};
