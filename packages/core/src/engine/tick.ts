/**
 * The pure tick orchestrator (ENG-01 / ENGINE.md Pipeline). This is the convergence point of the
 * whole engine: one deterministic reducer `tick(state, inputs) → { state', layout, decompositions }`
 * that threads the already-scored board through damping and the solver in a FIXED stage order and
 * returns the next immutable `EngineState` plus the solved `Layout`.
 *
 * SEAM DECISION: `TickInputs.scored` is the board scored UPSTREAM via `scoreBoard(inputs, profile,
 * now)`, which applies the ENG-07 user-intent overrides AFTER scoring and the ENG-08 anti-filter-
 * bubble Affinity floor DURING scoring — so `tick` consumes a pre-scored, override-applied,
 * salience-ordered board and never re-runs scoring.
 *
 * STAGE ORDER (05-01 — nothing may move behind the user's back):
 *   [1 Budget]  — the per-hour move budget is `inputs.moveBudgetPerHour` when the resolver passed one,
 *                 else 1 under Keep-still (`sensoryStill`) and 3 otherwise.
 *   [2 Damp]    — per widget: hysteresis (δ=0.06) → dwell (2/10 ticks) → move budget. A widget in
 *                 `intentIds` (the user just pinned/snoozed/shelved/muted it) commits its proposed
 *                 tier immediately, uncharged. A widget with NO committed tier yet (fresh board or
 *                 newly added) commits its band tier immediately and uncharged too: it is already
 *                 drawn at that tier, so the budget — which meters VISIBLE movement — is untouched. A budget-denied dwell commit keeps its dwell counter at
 *                 `dwellNeeded - 1` so it retries next tick instead of re-dwelling (IN-04).
 *   [3 Lock]    — a board with no rendered layout yet is placed once, locked or not: nothing is on
 *                 screen to hold, and the placement is remembered so a lock holds it from then on.
 *                 After that, focus lock with no intents: return the PRIOR rendered layout verbatim. Focus lock
 *                 WITH intents: re-place only the intent widgets; every other widget keeps its prior
 *                 relative order, no budget is spent, and a reflow stays owed.
 *   [4 Order]   — within-tier reorders are budgeted. Widgets whose tier just committed, intent widgets
 *                 and T0 widgets may move freely; every other widget is held in its prior relative
 *                 order unless one move can be charged for the reorder (`mergeHeldOrder`).
 *   [5 Hero]    — the hero clamp is BOARD-LEVEL (WR-01): the next hero is compared with the previously
 *                 RENDERED hero (`lastLayout.heroId`), never guessed from committed tiers. A change at
 *                 most once per 15 minutes; intent- and T0-driven changes are exempt and uncharged.
 *                 The clamp is decided before the reorder is charged so a held hero costs nothing.
 *   [6 Solve]   — `solveLayout` over the final order with committed tiers (C1 one hero = index 0).
 *
 * Determinism (DF-014 / ENG-06): every number comes from `inputs`/`state`; `inputs.now` is the
 * injected epoch-ms and the only entropy port is `inputs.rng` (unused — every ordering here is a
 * total order over ids). Replaying an identical `(state, inputs)` produces a byte-identical layout.
 */

import {
  applyDwell,
  applyMoveBudget,
  heroChangeAllowed,
  MOVE_BUDGET_PER_HOUR,
  requiredDwell,
  resolveTierWithHysteresis,
  STILL_MOVE_BUDGET_PER_HOUR,
  withDwell,
  withHeroChange,
  withTier,
} from '../damping/index.js';
import { solveLayout } from '../layout/solve.js';
import type { Layout } from '../layout/types.js';
import { TIER_SPECS } from '../layout/types.js';
import type { SizeTier, WidgetScore } from '../salience/types.js';
import type { EngineState, TickInputs, TickResult } from './types.js';

const NO_IDS: ReadonlySet<string> = new Set();

/**
 * Rebuild a `WidgetScore[]` whose `tier` is the COMMITTED tier for each widget (from
 * `tierByWidget`), preserving the input salience order. A widget with no committed tier yet (cold
 * start) keeps its scored band tier.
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
 * Merge a proposed order with the prior rendered order so that only `movable` widgets take their
 * proposed index; every other widget keeps its PRIOR relative order and fills the remaining slots.
 * A widget absent from `priorOrder` (newly added) is always movable; a widget absent from `proposed`
 * (removed) is dropped. O(n) over the board.
 */
export const mergeHeldOrder = (
  proposed: readonly string[],
  priorOrder: readonly string[],
  movable: ReadonlySet<string>,
): readonly string[] => {
  const present = new Set(proposed);
  const prior = new Set(priorOrder);
  const isMovable = (id: string): boolean => movable.has(id) || !prior.has(id);
  // One held entry per non-movable proposed id, in prior relative order.
  const held = priorOrder.filter((id) => present.has(id) && !isMovable(id));
  let next = 0;
  return proposed.map((id) => {
    if (isMovable(id)) {
      return id;
    }
    const heldId = held[next];
    next += 1;
    // `held` has exactly one entry per non-movable proposed id, so `heldId` is always defined; the
    // fallback only keeps the function total for the type checker.
    return heldId ?? id;
  });
};

const sameOrder = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/** Solve a layout over `order`, looking each id up in `committed` (unknown ids are skipped). */
const solveInOrder = (order: readonly string[], committed: readonly WidgetScore[]): Layout => {
  const byId = new Map(committed.map((w) => [w.widgetId, w]));
  return solveLayout(
    order.flatMap((id) => {
      const w = byId.get(id);
      return w === undefined ? [] : [w];
    }),
  );
};

/** The per-tick context every damping stage reads. */
interface TickContext {
  readonly now: number;
  readonly dwellNeeded: number;
  readonly budgetPerHour: number;
  readonly intents: ReadonlySet<string>;
  readonly t0: ReadonlySet<string>;
}

interface DampResult {
  readonly state: EngineState;
  readonly changed: ReadonlySet<string>;
  readonly deferred: boolean;
}

/** [2 Damp] — thread every widget through hysteresis → dwell → budget, intents bypassing all three. */
const dampTiers = (
  state: EngineState,
  scored: readonly WidgetScore[],
  ctx: TickContext,
): DampResult => {
  let working = state;
  let deferred = false;
  const changed = new Set<string>();

  for (const w of scored) {
    const id = w.widgetId;
    const currentTier = working.tierByWidget.get(id);
    const proposed = resolveTierWithHysteresis(w.score, currentTier, TIER_SPECS);

    if (ctx.intents.has(id)) {
      // User intent: commit now, no dwell, no budget charge (like T0).
      working = withDwell(working, id, 0);
      if (proposed !== currentTier) {
        working = withTier(working, id, proposed);
        changed.add(id);
      }
      continue;
    }

    if (currentTier === undefined) {
      // First sight: the widget is already drawn at its band tier (`withCommittedTiers`), so
      // committing it moves nothing visible. Free like T0 and intents — no dwell, no budget — and
      // NOT `changed`: seeding a tier never buys a free reorder. A newly added widget is movable in
      // [4 Order] anyway because it is absent from the prior order (`mergeHeldOrder`).
      working = withTier(withDwell(working, id, 0), id, proposed);
      continue;
    }

    const t0Flag = ctx.t0.has(id);
    const dwellResult = applyDwell(working, id, proposed, currentTier, t0Flag, ctx.dwellNeeded);
    working = dwellResult.state;
    if (!dwellResult.commit) {
      if (proposed !== currentTier) {
        deferred = true; // still dwelling — owed next tick.
      }
      continue;
    }

    const budgetResult = applyMoveBudget(working, ctx.now, false, t0Flag, ctx.budgetPerHour);
    if (!budgetResult.allowed) {
      // IN-04: keep the dwell one short of commit so the next tick retries instead of re-dwelling.
      working = withDwell(working, id, ctx.dwellNeeded - 1);
      deferred = true; // budget exhausted — defer, never drop (D-04).
      continue;
    }
    working = withTier(budgetResult.state, id, proposed);
    if (proposed !== currentTier) {
      changed.add(id);
    }
  }

  return { state: working, changed, deferred };
};

/**
 * [3 Lock] with intents: only the intent widgets are re-placed (new tier + proposed position); every
 * other widget keeps its committed tier and prior relative order. Nothing is charged; dwell counters
 * are untouched; a reflow stays owed for the rest of the board.
 */
const lockedIntentTick = (
  state: EngineState,
  prev: Layout,
  damped: EngineState,
  inputs: TickInputs,
  intents: ReadonlySet<string>,
): TickResult => {
  const tierByWidget = new Map(state.tierByWidget);
  // Seed every newly rendered widget at the band tier it is drawn at (free, moves nothing) so the
  // next unlocked tick damps it from there instead of re-tiering it as a "first" commit.
  for (const w of inputs.scored) {
    if (!tierByWidget.has(w.widgetId)) {
      tierByWidget.set(w.widgetId, w.tier);
    }
  }
  for (const id of intents) {
    const tier = damped.tierByWidget.get(id);
    if (tier !== undefined) {
      tierByWidget.set(id, tier);
    }
  }
  const committed = withCommittedTiers(inputs.scored, tierByWidget);
  const order = mergeHeldOrder(
    committed.map((w) => w.widgetId),
    prev.order,
    intents,
  );
  const layout = solveInOrder(order, committed);
  return {
    state: { ...state, tierByWidget, pendingReflow: true, lastLayout: layout },
    layout,
    decompositions: inputs.scored,
  };
};

interface OrderResult {
  readonly order: readonly string[];
  readonly state: EngineState;
  readonly deferred: boolean;
}

/**
 * [4 Order] + [5 Hero] — decide the rendered order against the previously rendered layout. The hero
 * clamp is applied to the proposal first; the remaining reorder costs one move when anything other
 * than a free-moving widget changed position, and is held (prior relative order) when the budget is
 * spent. The hero-change window is stamped only when the rendered hero actually changes.
 */
const settleOrder = (
  working: EngineState,
  proposed: readonly string[],
  prev: Layout,
  ctx: TickContext,
  changed: ReadonlySet<string>,
): OrderResult => {
  const prevHero = prev.heroId;
  const heroPresent = proposed.includes(prevHero);
  const exempt = (heroId: string): boolean =>
    ctx.intents.has(heroId) || ctx.intents.has(prevHero) || ctx.t0.has(heroId);

  let candidate = proposed;
  let deferred = false;
  const top = proposed[0];
  if (
    heroPresent &&
    top !== undefined &&
    top !== prevHero &&
    !exempt(top) &&
    !heroChangeAllowed(working, ctx.now)
  ) {
    candidate = [prevHero, ...proposed.filter((id) => id !== prevHero)];
    deferred = true; // the hero change is owed once the 15-min window clears.
  }

  const movable = new Set([...changed, ...ctx.intents, ...ctx.t0]);
  const held = mergeHeldOrder(candidate, prev.order, movable);
  let order = candidate;
  let next = working;
  if (!sameOrder(held, candidate)) {
    const budget = applyMoveBudget(working, ctx.now, false, false, ctx.budgetPerHour);
    if (budget.allowed) {
      next = budget.state;
    } else {
      order = held;
      deferred = true;
    }
  }

  const hero = order[0];
  if (heroPresent && hero !== undefined && hero !== prevHero && !exempt(hero)) {
    next = withHeroChange(next, ctx.now);
  }
  return { order, state: next, deferred };
};

/**
 * The pure engine tick. `inputs.scored` is the salience-ordered, override-applied board; `t0` names
 * the widgets carrying a T0 alert this tick (optional — absent means none). Returns the next state,
 * the solved layout, and the decompositions carried through verbatim for the Why overlay.
 */
export const tick = (
  state: EngineState,
  inputs: TickInputs,
  t0: ReadonlySet<string> = NO_IDS,
): TickResult => {
  const intents = inputs.intentIds ?? NO_IDS;
  const ctx: TickContext = {
    now: inputs.now,
    dwellNeeded: requiredDwell({
      sensoryStill: inputs.sensoryStill,
      essentialOnly: inputs.essentialOnly,
    }),
    budgetPerHour:
      inputs.moveBudgetPerHour ??
      (inputs.sensoryStill ? STILL_MOVE_BUDGET_PER_HOUR : MOVE_BUDGET_PER_HOUR),
    intents,
    t0,
  };

  const damped = dampTiers(state, inputs.scored, ctx);
  const prev = state.lastLayout;

  if (prev === null) {
    // The first placement. Forgetting it under a lock would solve the board afresh on every locked
    // tick, moving it under the user until they let go.
    const layout = solveLayout(withCommittedTiers(inputs.scored, damped.state.tierByWidget));
    return {
      state: {
        ...damped.state,
        pendingReflow: inputs.focusLocked || damped.deferred,
        lastLayout: layout,
      },
      layout,
      decompositions: inputs.scored,
    };
  }

  if (inputs.focusLocked) {
    if (intents.size > 0) {
      return lockedIntentTick(state, prev, damped.state, inputs, intents);
    }
    // Furniture does not move while someone is sitting on it: discard this tick's commits and return
    // the PRIOR rendered layout (CR-02).
    return {
      state: { ...state, pendingReflow: true },
      layout: prev,
      decompositions: inputs.scored,
    };
  }

  const committed = withCommittedTiers(inputs.scored, damped.state.tierByWidget);

  const settled = settleOrder(
    damped.state,
    committed.map((w) => w.widgetId),
    prev,
    ctx,
    damped.changed,
  );
  const layout = solveInOrder(settled.order, committed);
  return {
    state: {
      ...settled.state,
      pendingReflow: damped.deferred || settled.deferred,
      lastLayout: layout,
    },
    layout,
    decompositions: inputs.scored,
  };
};
