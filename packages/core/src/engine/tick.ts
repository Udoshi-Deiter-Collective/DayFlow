/**
 * The pure tick orchestrator (ENG-01 / ENGINE.md Pipeline). This is the convergence point of the
 * whole Phase-4 engine: one deterministic reducer `tick(state, inputs) → { state', layout,
 * decompositions }` that threads the already-scored board through damping and the solver in a FIXED
 * stage order and returns the next immutable `EngineState` plus the solved `Layout`.
 *
 * SEAM DECISION (documented for the SUMMARY): 04-01's `TickInputs` carries `scored:
 * readonly WidgetScore[]` — the board is scored UPSTREAM via `scoreBoard(inputs, profile, now)`, which
 * applies the ENG-07 user-intent overrides (pin floor / mute ceiling / snooze-to-zero) AFTER scoring
 * and the ENG-08 anti-filter-bubble Affinity floor DURING scoring — so `inputs.scored` is already
 * override-applied and salience-ordered when `tick` receives it. So `tick` consumes the pre-scored,
 * override-applied, salience-ordered board; it does NOT re-run scoring. This keeps the reducer a pure
 * projection over `scored` and matches the committed engine/types.ts.
 *
 * STAGE ORDER (ENGINE.md Pipeline; the composed damping order is fixed by 04-04's SUMMARY):
 *   [3 Score]   — done upstream; `inputs.scored` is the salience-ordered board (the ENG-08 anti-
 *                 filter-bubble Affinity floor applied DURING scoring in `scoreWidget`, and the
 *                 ENG-07 user-intent overrides applied AFTER scoring in `scoreBoard`).
 *   [4 Damp]    — per widget, in order: hysteresis (δ=0.06) → dwell (2/10 ticks) → move budget
 *                 (≤3/hr + ≤1 hero/15min, T0 exempt). The immutable EngineState is threaded through
 *                 each step; a damping decision that defers (dwell not met, or budget exhausted)
 *                 keeps the widget at its PRIOR committed tier and marks `pendingReflow`.
 *   [gate]      — focus-lock: if `inputs.focusLocked`, DO NOT commit any tier change this tick;
 *                 set `state'.pendingReflow = true` and return the PRIOR layout (rebuilt from the
 *                 committed `tierByWidget`). *Furniture does not move while someone is sitting on it.*
 *   [5 Solve]   — `solveLayout(committedScored)` produces the Layout (C1 one hero, C2 order=a11y
 *                 order, …). On a focus-locked tick the prior layout is returned instead.
 *
 * Determinism (DF-014 / ENG-06): every number comes from `inputs`/`state`; `inputs.now` is passed to
 * the budget mechanism (the injected epoch-ms, never an ambient wall clock); the only entropy port is
 * `inputs.rng` (unused here — the scorer + solver are id-tiebreak total orders, so no random draw is
 * needed). Replaying an identical `(state, inputs)` produces a byte-identical layout.
 */

import {
  applyDwell,
  applyMoveBudget,
  requiredDwell,
  resolveTierWithHysteresis,
  withTier,
} from '../damping/index.js';
import { solveLayout } from '../layout/solve.js';
import type { Layout } from '../layout/types.js';
import { TIER_SPECS } from '../layout/types.js';
import type { SizeTier, WidgetScore } from '../salience/types.js';
import type { EngineState, TickInputs, TickResult } from './types.js';

/** A widget carries a T0 alert iff its id is in this tick's T0 set (safety bypasses dwell + budget). */
const isT0 = (widgetId: string, t0: ReadonlySet<string>): boolean => t0.has(widgetId);

/**
 * Rebuild a `WidgetScore[]` whose `tier` is the COMMITTED tier for each widget (from
 * `tierByWidget`), preserving the input salience order. Used to solve the layout from the damped
 * state rather than the raw band classification. A widget with no committed tier yet (cold start)
 * keeps its scored band tier.
 */
const withCommittedTiers = (
  scored: readonly WidgetScore[],
  tierByWidget: ReadonlyMap<string, SizeTier>,
): readonly WidgetScore[] =>
  scored.map((w) => {
    const committed = tierByWidget.get(w.widgetId);
    return committed === undefined ? w : { ...w, tier: committed };
  });

/**
 * The pure engine tick. `inputs.scored` is the salience-ordered, override-applied board; `t0` names
 * the widgets carrying a T0 alert this tick (optional — absent means none). Returns the next state,
 * the solved layout, and the decompositions carried through verbatim for the Why overlay.
 */
export const tick = (
  state: EngineState,
  inputs: TickInputs,
  t0: ReadonlySet<string> = new Set(),
): TickResult => {
  const dwellNeeded = requiredDwell({
    sensoryStill: inputs.sensoryStill,
    essentialOnly: inputs.essentialOnly,
  });

  // The hero this tick is the salience-top widget (C1 is enforced by the solver; this is used only to
  // detect a hero CHANGE for the ≤1-hero/15-min budget clamp).
  const nextHeroId = inputs.scored[0]?.widgetId;
  const priorHeroId = state.tierByWidget.size === 0 ? undefined : findCommittedHero(state);

  let working = state;
  let deferred = false;

  // [4 Damp] — thread each widget through hysteresis → dwell → budget in fixed order.
  for (const w of inputs.scored) {
    const currentTier = working.tierByWidget.get(w.widgetId);
    const t0Flag = isT0(w.widgetId, t0);

    // 1. hysteresis: the sticky proposed tier given the current committed tier.
    const proposed = resolveTierWithHysteresis(w.score, currentTier, TIER_SPECS);

    // 2. dwell: a non-T0 change must hold for `dwellNeeded` consecutive ticks before it commits.
    const dwellResult = applyDwell(working, w.widgetId, proposed, currentTier, t0Flag, dwellNeeded);
    working = dwellResult.state;
    if (!dwellResult.commit) {
      if (proposed !== currentTier) {
        deferred = true; // a change was proposed but is still dwelling — owed next tick.
      }
      continue;
    }

    // 3. move budget: a committed change still spends from the ≤3/hr (+ ≤1 hero/15min) budget. A hero
    //    change is one where this widget is the new salience-top AND it was not the prior hero.
    const isHeroChange = w.widgetId === nextHeroId && w.widgetId !== priorHeroId;
    const budgetResult = applyMoveBudget(working, inputs.now, isHeroChange, t0Flag);
    working = budgetResult.state;
    if (!budgetResult.allowed) {
      deferred = true; // budget exhausted — defer, never drop (D-04).
      continue;
    }

    // Commit the tier change into the threaded state.
    working = withTier(working, w.widgetId, proposed);
  }

  // [gate] focus-lock: while attention is on the board, NOTHING moves. Discard this tick's committed
  // tier changes, mark a reflow owed, and return the genuinely PRIOR layout (state.lastLayout) so the
  // board cannot reorder under the user's pointer (CR-02). On the very first (cold) locked tick there
  // is no prior layout yet, so fall back to a committed-tier solve.
  if (inputs.focusLocked) {
    const frozen =
      state.lastLayout ?? solveLayout(withCommittedTiers(inputs.scored, state.tierByWidget));
    return {
      state: { ...state, pendingReflow: true },
      layout: frozen,
      decompositions: inputs.scored,
    };
  }

  // [5 Solve] — build the layout from the committed tiers. `pendingReflow` stays true iff a change is
  // still owed (dwelling or budget-deferred) so a future unlocked/under-budget tick applies it.
  const committedScored = withCommittedTiers(inputs.scored, working.tierByWidget);
  const layout: Layout = solveLayout(committedScored);

  return {
    state: { ...working, pendingReflow: deferred, lastLayout: layout },
    layout,
    decompositions: inputs.scored,
  };
};

/**
 * Find the widget currently committed to the hero tier, or `undefined` if none. Deterministic: there
 * is at most one hero in committed state (the solver enforces C1), so the first match is canonical.
 */
const findCommittedHero = (state: EngineState): string | undefined => {
  for (const [widgetId, tier] of state.tierByWidget) {
    if (tier === 'hero') {
      return widgetId;
    }
  }
  return undefined;
};
