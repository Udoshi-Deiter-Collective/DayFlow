/**
 * describePlacement — the single source of Why copy (BOARD-03 / D-14).
 *
 * Every placement explains itself in plain language built ONLY from the engine's real decomposition:
 * the top contributing terms, the user override that applied (WR-02 `overrideApplied`), any recipe
 * that matched, and the hold/hysteresis state. No copy is invented outside the fixed phrase maps
 * below, so the Why surface can never overstate evidence (T-05-07-03):
 *   - sample Watches say "Sample" and never claim a deviation (no "Surprise" term, no "usual");
 *   - recipes are shown as "Rule matched: … (no effect on order)" because in R3 they carry no boost.
 *
 * Purity: no React, no ambient clock, no locale APIs. Time formatting is injected via `formatTime`
 * so the ui package stays clock- and locale-free and the output is deterministic.
 *
 * exactOptionalPropertyTypes: optional output fields are present-or-absent, never `undefined`.
 */

import type { FiredRecipe, ScoreTerm, SizeTier, WidgetScore } from '@dayflow/core';
import { SALIENCE_TERM_ORDER } from '@dayflow/core';

/**
 * A scored widget plus the recipes that fired for it. Core's `WidgetScore` already carries the
 * signed per-term decomposition (weight, value, contribution; Q negative) and `overrideApplied`;
 * the recipes are evaluated separately (`evaluateRecipes`) and joined here for the Why surface.
 */
export interface SalienceDecomposition extends WidgetScore {
  readonly firedRecipes: readonly FiredRecipe[];
}

/** Why a widget is not moving right now. */
export type HoldState = 'none' | 'held' | 'still' | 'focus-lock';

export interface PlacementInput {
  readonly decomposition: SalienceDecomposition;
  readonly kind: 'desk' | 'weather-day' | 'sample';
  /** Current volume over the user's learned usual; `null` while the baseline is still provisional. */
  readonly usualRatio: number | null;
  readonly hoursSinceNew: number | null;
  readonly holdState: HoldState;
  readonly snoozedUntil?: number;
  readonly tuningNote?: string;
  /** Injected so ui stays clock- and locale-free. */
  readonly formatTime: (epochMs: number) => string;
}

export interface PlacementExplanation {
  readonly headline: string;
  readonly terms: readonly string[];
  readonly sentence: string;
  readonly ruleNote?: string;
  readonly holdNote?: string;
  readonly tuningNote?: string;
  readonly tier: SizeTier;
}

export const TERM_LABELS: Readonly<Record<ScoreTerm, string>> = {
  D: 'Surprise',
  H: 'Coming up',
  A: 'Actionable',
  V: 'Moving fast',
  F: 'You often open this',
  N: 'New',
  Q: 'Quiet for a while',
};

/** Contributions below this magnitude are noise, not a reason worth naming. */
const MIN_CONTRIBUTION = 0.02;
const MAX_TERMS = 3;

const PROVISIONAL_CLAUSE = 'Still learning your usual (under 7 days of history)';

const HOLD_NOTES: Readonly<Record<Exclude<HoldState, 'none'>, string>> = {
  held: 'Held in place: changes wait for your board to settle',
  still: 'Keep my layout still is on',
  'focus-lock': "Held while you're using the board",
};

const TERM_HEADLINES: Readonly<Record<Exclude<ScoreTerm, 'D'>, string>> = {
  H: 'Something is coming up',
  A: 'You can act on this',
  V: 'Moving fast',
  F: 'You often open this',
  N: 'Something new arrived',
  Q: 'Quiet for a while',
};

const STEADY = 'Steady: nothing unusual';
const SAMPLE = 'Sample: example data, placed by its template';

const termIndex = (term: ScoreTerm): number => SALIENCE_TERM_ORDER.indexOf(term);

/**
 * Rank terms by |contribution| (Q lowers the score but still explains placement), ties broken by the
 * fixed summation order so the result is a total, deterministic order.
 */
const rankTerms = (d: SalienceDecomposition, excludeDeviation: boolean): readonly ScoreTerm[] =>
  d.decomposition
    .filter((t) => Math.abs(t.contribution) >= MIN_CONTRIBUTION)
    .filter((t) => !(excludeDeviation && t.term === 'D'))
    .slice()
    .sort((a, b) => {
      const diff = Math.abs(b.contribution) - Math.abs(a.contribution);
      return diff !== 0 ? diff : termIndex(a.term) - termIndex(b.term);
    })
    .slice(0, MAX_TERMS)
    .map((t) => t.term);

const finiteRatio = (r: number | null): number | null =>
  r !== null && Number.isFinite(r) && r > 0 ? r : null;

const deviationHeadline = (kind: PlacementInput['kind'], ratio: number | null): string => {
  if (kind === 'desk' && ratio !== null) {
    const shown = ratio.toFixed(1);
    return ratio >= 1
      ? `Busier than usual: ${shown}× your usual volume`
      : `Quieter than usual: ${shown}× your usual volume`;
  }
  return 'Different from your usual';
};

const noveltyHeadline = (hoursSinceNew: number | null): string => {
  if (hoursSinceNew === null || !Number.isFinite(hoursSinceNew) || hoursSinceNew < 0) {
    return TERM_HEADLINES.N;
  }
  return hoursSinceNew < 1
    ? `${TERM_HEADLINES.N} in the last hour`
    : `${TERM_HEADLINES.N} ${Math.round(hoursSinceNew)}h ago`;
};

const overrideHeadline = (input: PlacementInput): string | null => {
  switch (input.decomposition.overrideApplied) {
    case 'pin':
      return 'Pinned by you';
    case 'mute':
      return 'Muted by you';
    case 'snooze':
      return input.snoozedUntil !== undefined
        ? `Snoozed until ${input.formatTime(input.snoozedUntil)}`
        : 'Snoozed by you';
    case undefined:
      return null;
    default: {
      const unreachable: never = input.decomposition.overrideApplied;
      return unreachable;
    }
  }
};

export const describePlacement = (input: PlacementInput): PlacementExplanation => {
  const { decomposition: d, kind } = input;
  const ratio = finiteRatio(input.usualRatio);
  const override = overrideHeadline(input);
  // An override owns the placement outright, so no scoring term is offered as the reason.
  const ranked = override !== null ? [] : rankTerms(d, kind === 'sample');
  const terms = ranked.map((t) => TERM_LABELS[t]);
  const top = ranked[0];

  const headline =
    override ??
    (kind === 'sample'
      ? SAMPLE
      : top === undefined
        ? STEADY
        : top === 'D'
          ? deviationHeadline(kind, ratio)
          : top === 'N'
            ? noveltyHeadline(input.hoursSinceNew)
            : TERM_HEADLINES[top]);

  const parts = [`${headline}.`];
  if (terms.length > 0) {
    parts.push(`Main factors: ${terms.join(', ')}.`);
  }
  if (kind !== 'sample' && ratio === null) {
    parts.push(`${PROVISIONAL_CLAUSE}.`);
  }

  const recipeNames = d.firedRecipes.map((r) => r.name);
  return {
    headline,
    terms,
    sentence: parts.join(' '),
    tier: d.tier,
    ...(recipeNames.length > 0
      ? { ruleNote: `Rule matched: ${recipeNames.join(', ')} (no effect on order)` }
      : {}),
    ...(input.holdState !== 'none' ? { holdNote: HOLD_NOTES[input.holdState] } : {}),
    ...(input.tuningNote !== undefined ? { tuningNote: input.tuningNote } : {}),
  };
};
