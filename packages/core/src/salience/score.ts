/**
 * Stage 3 salience scorer (ENG-01 / ENGINE.md Stage 3). Pure, zero-dep, deterministic.
 *
 *   S(w,t) = clamp01( wD·D + wH·H + wA·A + wV·V + wF·F + wN·N − wQ·Q )
 *
 * Two correctness invariants are load-bearing and are proven by property tests (04-02):
 *
 *  1. FIXED f64 summation order (RESEARCH Pitfall 1 / T-04-04). The six positive contributions and
 *     the single negative Q contribution are summed as a literal ordered expression
 *     (`cD + cH + cA + cV + cF + cN + cQ`) — NEVER via `reduce` over the decomposition array or a
 *     Map. Non-associative float addition means a different order yields a last-ULP difference
 *     between V8 builds / input orderings, which would flake the golden-layout determinism gate.
 *     The seven signed contributions therefore sum to the PRE-CLAMP score within 1e-9 (DF-002).
 *
 *  2. Anti-filter-bubble floor (ENG-08 / D-03 / T-04-05). When a widget is a genuine anomaly
 *     (`deviationSigma > 2.5σ`) or carries a T0/T1 alert, Affinity's NEGATIVE contribution is
 *     floored at 0 so personalization can never hide a real anomaly ("a user who normally ignores
 *     their bank balance still needs to see it when it is wrong"). A positive Affinity contribution
 *     is unaffected. The predicate lives in `overrides.ts#affinityFloorApplies`.
 *
 * Determinism (DF-014 / ENG-06): no ambient clock or entropy. `scoreBoard`'s sort uses a total-order
 * comparator (score DESC, then cold-start template rank ASC, then `widgetId.localeCompare`) — never
 * an rng tiebreak.
 */

import { TIER_SPECS } from '../layout/types.js';
import { clamp01 } from './components.js';
import { affinityFloorApplies, resolveOverride } from './overrides.js';
import type {
  SalienceProfile,
  ScoreDecomposition,
  SizeTier,
  WidgetScore,
  WidgetScoringInput,
} from './types.js';

/**
 * Classify a clamped score into its size tier by the ENGINE.md Stage 5 score bands
 * (hero ≥ 0.82, primary ≥ 0.58, standard ≥ 0.34, compact ≥ 0.16, else shelved). `TIER_SPECS` is the
 * single source of truth, already ordered highest-first, so the first spec whose `minScore` the
 * score meets wins. The hard "exactly one hero" constraint (C1) is the solver's job (04-04); here
 * `tier` is purely the band classification.
 */
const tierForScore = (score: number): SizeTier => {
  for (const spec of TIER_SPECS) {
    if (score >= spec.minScore) {
      return spec.tier;
    }
  }
  // TIER_SPECS' last row is shelved at minScore 0, so this is unreachable for a clamped score; the
  // explicit fallback keeps the function total.
  return 'shelved';
};

/**
 * Score one widget: build the seven-term decomposition in SALIENCE_TERM_ORDER, sum the contributions
 * as a FIXED-order literal expression, clamp to [0,1], and classify the tier. The Affinity
 * contribution is floored at 0 when the anti-filter-bubble guard applies.
 *
 * The returned `score` is clamped, but the decomposition's seven `contribution` values sum to the
 * PRE-CLAMP raw within 1e-9 — the Why overlay (BOARD-03) renders the real decomposition, and the
 * sum-tolerance property test recomputes the raw and compares.
 */
export const scoreWidget = (input: WidgetScoringInput, profile: SalienceProfile): WidgetScore => {
  const c = input.components;

  // Each signed contribution, computed once. Q is the only negative term.
  const cD = profile.wD * c.D;
  const cH = profile.wH * c.H;
  const cA = profile.wA * c.A;
  const cV = profile.wV * c.V;
  // Anti-filter-bubble floor (ENG-08): a negative Affinity contribution is clamped to 0 for a
  // >2.5σ / T0 / T1 widget so the anomaly is never suppressed; a positive one is unchanged.
  const rawF = profile.wF * c.F;
  const cF = affinityFloorApplies(input) ? Math.max(0, rawF) : rawF;
  const cN = profile.wN * c.N;
  const cQ = -(profile.wQ * c.Q);

  // FIXED f64 summation order (D,H,A,V,F,N,−Q) as a literal expression. Do NOT reduce over the
  // decomposition array — that reintroduces the order hazard (RESEARCH Pitfall 1).
  const raw = cD + cH + cA + cV + cF + cN + cQ;
  const score = clamp01(raw);

  // Decomposition in SALIENCE_TERM_ORDER; `contribution` is already signed (and already floored for F).
  const decomposition: readonly ScoreDecomposition[] = [
    { term: 'D', weight: profile.wD, value: c.D, contribution: cD },
    { term: 'H', weight: profile.wH, value: c.H, contribution: cH },
    { term: 'A', weight: profile.wA, value: c.A, contribution: cA },
    { term: 'V', weight: profile.wV, value: c.V, contribution: cV },
    { term: 'F', weight: profile.wF, value: c.F, contribution: cF },
    { term: 'N', weight: profile.wN, value: c.N, contribution: cN },
    { term: 'Q', weight: profile.wQ, value: c.Q, contribution: cQ },
  ];

  return { widgetId: input.widgetId, score, decomposition, tier: tierForScore(score) };
};

/** A scored widget paired with the input-side template rank it sorts by (never put on WidgetScore). */
interface RankedScore {
  readonly score: WidgetScore;
  readonly templateRank: number | undefined;
}

/**
 * Compare two template ranks ascending, treating an absent rank as after every present rank (D-33).
 * Explicit branches — never `Infinity - Infinity`, which is NaN and would break the total order.
 */
const compareTemplateRank = (a: number | undefined, b: number | undefined): number => {
  if (a === undefined) {
    return b === undefined ? 0 : 1;
  }
  if (b === undefined) {
    return -1;
  }
  return a - b;
};

/**
 * The salience total order: score DESC, then cold-start template rank ASC (absent last, D-33), then
 * `widgetId.localeCompare` ASC. Widgets without a template rank keep the pre-D-33 order exactly.
 */
const compareSalience = (a: RankedScore, b: RankedScore): number =>
  b.score.score - a.score.score ||
  compareTemplateRank(a.templateRank, b.templateRank) ||
  a.score.widgetId.localeCompare(b.score.widgetId);

/**
 * Score a whole board, apply the ENG-07 user-intent overrides, and return the widgets in salience
 * order: score DESC, ties broken by cold-start `templateRank` ascending (absent last, D-33), then by
 * `widgetId.localeCompare` ascending.
 *
 * `now` is the INJECTED epoch-ms (never `Date.now` — DF-014 / ENG-06) and is REQUIRED so no caller
 * can silently drop override application: a missing `now` is a type error (T-04-24). It is threaded
 * to `resolveOverride`, which — AFTER scoring — applies pin floor / mute ceiling / snooze-to-zero to
 * each widget's score (precedence: snooze > mute > pin). When an override changes a widget's score,
 * its tier is RE-DERIVED from the overridden score via the same `tierForScore` band classifier used
 * during scoring, so a muted would-be hero correctly reports `tier: 'shelved'`, and the widget is
 * marked with `overrideApplied` so the Why overlay can explain why the score differs from the
 * decomposition's raw sum (WR-02). The anti-filter-bubble Affinity floor (ENG-08) is NOT applied
 * here — it acts on the Affinity contribution DURING scoring inside `scoreWidget`.
 *
 * The comparator is a total order with an explicit deterministic tiebreak (RESEARCH Pattern 2) —
 * identical input always yields the same order, which is the precondition for the byte-identical
 * golden-layout gate (ENG-06). `scoreWidget` is mapped over a fresh array so the input is never
 * mutated, and a no-override widget short-circuits to its unmodified `WidgetScore`.
 */
export const scoreBoard = (
  inputs: readonly WidgetScoringInput[],
  profile: SalienceProfile,
  now: number,
): readonly WidgetScore[] => {
  return inputs
    .map((input): RankedScore => {
      const base = scoreWidget(input, profile);
      const r = resolveOverride(base.score, input, now);
      const score: WidgetScore =
        r.applied !== undefined
          ? { ...base, score: r.score, tier: tierForScore(r.score), overrideApplied: r.applied }
          : base;
      return { score, templateRank: input.templateRank };
    })
    .sort(compareSalience)
    .map((ranked) => ranked.score);
};
