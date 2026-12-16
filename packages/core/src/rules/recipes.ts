/**
 * Cross-domain recipe evaluator (D-09 / plan §4.2). The product's answer to PRD F2 (cross-domain
 * synthesis) WITHOUT an LLM: a pure, declarative IF/THEN projection over the user's own
 * `CrossDomainRecipe[]`. "If precipitation is likely before your outdoor plan, surface a synthesis
 * card." The evaluator reads a PRE-COMPUTED `RecipeContext` (no I/O, no clock, no entropy) and
 * returns the recipes that fired, each named for the Why overlay and carrying a bounded boost.
 *
 * Three hard invariants (threat register T-04-19):
 *
 *  1. BOUNDED BOOST — any declared `priorityBoost` is clamped to `MAX_RECIPE_BOOST` (0.15) so a
 *     recipe (user-authored or pasted-in) can never dominate the salience score. A greedy 0.5 boost
 *     becomes 0.15.
 *  2. CONFIRMATION GATE — `requiresConfirmation` is carried through verbatim; an external deep-link /
 *     calendar suggestion is returned as a PENDING `FiredRecipe`, never auto-applied. Applying an
 *     action is the caller's confirmed decision, outside this module.
 *  3. PURE PROJECTION — `evaluateRecipes` performs NO mutation and NO external effect. It reads the
 *     context and returns a fresh, deterministically-ordered array — no network calls, no logging,
 *     no ambient clock/entropy (acceptance grep + core-purity gate).
 *
 * Determinism (ENG-06): identical `(recipes, ctx)` always yields a deep-equal result; fired recipes
 * are returned in a fixed order (by `recipeId` ascending), independent of input order.
 */

import type { CrossDomainRecipe, RecipeAction, RecipeCondition } from '../tuning/types.js';

/** The hard upper bound on any recipe's priority boost (D-09). */
export const MAX_RECIPE_BOOST = 0.15;

/**
 * The pre-computed, pure inputs a recipe condition reads. The caller derives these from the current
 * board/metric state BEFORE calling the evaluator, so the evaluator itself stays free of I/O and of
 * any knowledge of how a stream's sigma or a calendar overlap was computed.
 *
 *  - `precipProbByWindow` / `outdoorEventsInWindow` are keyed by the recipe's `windowHours` rendered
 *    as a decimal string (e.g. `'6'`), so a weather recipe can look up exactly its own window.
 *  - `sigmaByStream` maps a stream key to its current robust-z magnitude.
 *  - `focusWindowActive` is true when the user is inside a declared focus block.
 */
export interface RecipeContext {
  readonly now: number;
  readonly precipProbByWindow: ReadonlyMap<string, number>;
  readonly outdoorEventsInWindow: ReadonlyMap<string, number>;
  readonly sigmaByStream: ReadonlyMap<string, number>;
  readonly focusWindowActive: boolean;
}

/**
 * One recipe that fired. `boost` is the clamped priority boost (0 for non-promotion actions);
 * `requiresConfirmation` is carried from the recipe so a confirmation-gated action is never silently
 * applied; `name` is the plain-language label the Why overlay renders.
 */
export interface FiredRecipe {
  readonly recipeId: string;
  readonly name: string;
  readonly action: RecipeAction;
  readonly boost: number;
  readonly requiresConfirmation: boolean;
}

/** Clamp a declared boost into [0, MAX_RECIPE_BOOST]. A negative declaration floors to 0. */
const clampBoost = (declared: number): number =>
  declared < 0 ? 0 : declared > MAX_RECIPE_BOOST ? MAX_RECIPE_BOOST : declared;

/**
 * The boost an action contributes before clamping: only `promote_synthesis_card` carries a
 * `priorityBoost`; overlay and shelve actions contribute none (0).
 */
const declaredBoost = (action: RecipeAction): number =>
  action.kind === 'promote_synthesis_card' ? action.priorityBoost : 0;

/**
 * Evaluate one condition against the context. Exhaustive switch over the three RecipeCondition kinds
 * with a `never` guard, so adding a condition kind without handling it fails typecheck
 * (noFallthroughCasesInSwitch + the default `never` assignment).
 */
const conditionFires = (condition: RecipeCondition, ctx: RecipeContext): boolean => {
  switch (condition.kind) {
    case 'weather_calendar_overlap': {
      const windowKey = String(condition.windowHours);
      const precip = ctx.precipProbByWindow.get(windowKey) ?? 0;
      const outdoorEvents = ctx.outdoorEventsInWindow.get(windowKey) ?? 0;
      return precip >= condition.precipProbMin && outdoorEvents > 0;
    }
    case 'metric_anomaly_cross_link': {
      const sigma = ctx.sigmaByStream.get(condition.streamKey);
      return sigma !== undefined && sigma >= condition.minSigma;
    }
    case 'focus_window_active':
      return ctx.focusWindowActive;
    /* v8 ignore start -- exhaustiveness guard: TypeScript proves every RecipeCondition kind is
       handled above, so this `never` branch is statically unreachable. It exists to turn adding an
       unhandled kind into a COMPILE error; it can never execute at runtime, so it is excluded from
       branch coverage rather than tested with an impossible input. */
    default: {
      const _exhaustive: never = condition;
      return _exhaustive;
    }
    /* v8 ignore stop */
  }
};

/**
 * Evaluate the enabled recipes against a pure context and return those that fired, each with a
 * clamped boost and its confirmation flag, ordered deterministically by `recipeId`. Pure: no
 * mutation of the inputs, no side effect, no ambient time/entropy.
 */
export const evaluateRecipes = (
  recipes: readonly CrossDomainRecipe[],
  ctx: RecipeContext,
): readonly FiredRecipe[] => {
  const fired: FiredRecipe[] = [];
  for (const r of recipes) {
    if (!r.enabled) {
      continue;
    }
    if (!conditionFires(r.condition, ctx)) {
      continue;
    }
    fired.push({
      recipeId: r.id,
      name: r.name,
      action: r.action,
      boost: clampBoost(declaredBoost(r.action)),
      requiresConfirmation: r.requiresConfirmation,
    });
  }
  return fired.sort((a, b) => a.recipeId.localeCompare(b.recipeId));
};
