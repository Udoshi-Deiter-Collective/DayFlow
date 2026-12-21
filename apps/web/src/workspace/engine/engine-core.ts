/**
 * The pure engine core (05-RESEARCH Pattern 2 / D-27). Node-testable; the engine worker is a thin
 * message shell around it.
 *
 * One tick: Watch contexts + the tuning profile → `watchScoringInput` → `resolveSalienceWeights` +
 * `coldStartWeights` → `scoreBoard` → `tick` → an `EngineSnapshot`. Tuning changes the engine's
 * INPUTS (weight offsets, Keep-still budget/dwell, essential-only dwell, horizon lens, half-life,
 * faucets), never a parallel UI sort.
 *
 * Boards (research Pattern 4): every scenario is its own board with its own `EngineState` (damping,
 * hero clamp, move budget, last layout), so switching scenarios never bleeds damping across boards
 * and each board has exactly one hero. At most `MAX_BOARDS` boards are kept, least-recently-used
 * evicted.
 *
 * Source Faucet mapping (shared with 05-12/05-18): a desk's faucet is closed when
 * `profile.intake.intentionalGate.gatedSourceIds` contains `desk:<desk>`. The `enabled` flag of the
 * intentional gate is NOT consulted: the faucet toggle writes only the id list.
 *
 * Shelf: core caps a muted Watch at the shelf ceiling (0.16), which still bands as `compact`, so the
 * core marks muted/shelved Watches as `shelved` itself. Pinned Watches are never shelved, and the
 * solver's hero is never shelved (C1: a non-empty board always has exactly one hero).
 *
 * Recipes are evaluated for the Why overlay only and never change a score (R3).
 *
 * Determinism (DF-014): the clock arrives as `req.now` and entropy as `seededRng(seed + version)`;
 * this module reads neither an ambient clock nor ambient entropy.
 */

import {
  type CrossDomainRecipe,
  coldStartWeights,
  EMPTY_ENGINE_STATE,
  type EngineState,
  evaluateRecipes,
  type FiredRecipe,
  type Layout,
  type ResolvedWeights,
  resolveSalienceWeights,
  type SizeTier,
  STILL_MOVE_BUDGET_PER_HOUR,
  scoreBoard,
  seededRng,
  solveLayout,
  type TuningProfile,
  tick,
  V1_GLOBAL_WEIGHTS,
  type WatchEvidence,
  type WatchInputContext,
  type WatchScoringParams,
  type WidgetScore,
  type WidgetScoringInput,
  watchEvidence,
  watchScoringInput,
} from '@dayflow/core';
import type { SalienceDecomposition } from '@dayflow/ui';
import type {
  EngineReason,
  EngineSnapshot,
  EngineTickRequest,
  WireWatchContext,
} from './protocol.js';

/** Boards kept in memory; the least-recently-used board beyond this is evicted. */
export const MAX_BOARDS = 16;

export interface EngineCore {
  restore(
    boardKey: string,
    order: readonly string[],
    tiers: Readonly<Record<string, SizeTier>>,
  ): void;
  setProfile(p: TuningProfile): void;
  setRecipes(r: readonly CrossDomainRecipe[]): void;
  submitIntent(ids: readonly string[]): void;
  tick(req: EngineTickRequest): EngineSnapshot;
}

interface BoardRecord {
  readonly state: EngineState;
  readonly prevOrder: readonly string[] | null;
  /** Set by `restore`/`setProfile`; the next tick of this board reports `profile`. */
  readonly profileChanged: boolean;
  /**
   * Set by `restore` (05-23 layout undo): the next tick charges the board's whole move budget and
   * stamps the hero clamp at its own `now`, so the restored layout holds for the trailing hour
   * instead of the engine re-applying the reorder the user just undid. User intents still bypass.
   */
  readonly holdRestored?: boolean;
}

const EMPTY_BOARD: BoardRecord = {
  state: EMPTY_ENGINE_STATE,
  prevOrder: null,
  profileChanged: false,
};

/** Spend the trailing hour's move budget and the hero window at `now` (see `holdRestored`). */
const holdRestoredLayout = (state: EngineState, now: number, budget: number): EngineState => ({
  ...state,
  moveTimestamps: [...state.moveTimestamps, ...Array.from({ length: budget }, () => now)],
  lastHeroChangeAt: now,
});

const FAUCET_PREFIX = 'desk:';

const closedDesks = (profile: TuningProfile): ReadonlySet<string> =>
  new Set(
    profile.intake.intentionalGate.gatedSourceIds
      .filter((id) => id.startsWith(FAUCET_PREFIX))
      .map((id) => id.slice(FAUCET_PREFIX.length)),
  );

/** Rebuild the core context from the wire: pairs → Map, faucet from the profile's closed desks. */
const fromWire = (w: WireWatchContext, closed: ReadonlySet<string>): WatchInputContext => {
  const { hourlyCounts, desk, faucetClosed, ...rest } = w;
  return {
    ...rest,
    hourlyCounts: new Map(hourlyCounts),
    faucetClosed: faucetClosed || (desk !== null && closed.has(desk)),
  };
};

/**
 * A `Layout` in exactly `order` with `tiers` (index 0 is the hero, C1). Used by `restore` so the
 * held layout has real per-breakpoint placements if a focus-locked tick returns it verbatim.
 */
const layoutInOrder = (
  order: readonly string[],
  tiers: Readonly<Record<string, SizeTier>>,
): Layout =>
  solveLayout(
    order.map(
      (id): WidgetScore => ({
        widgetId: id,
        score: 0,
        decomposition: [],
        tier: tiers[id] ?? 'standard',
      }),
    ),
  );

/** Tier per widget as the solver placed it (the 12-col breakpoint is complete; every bp has all ids). */
const placedTiers = (layout: Layout): Map<string, SizeTier> => {
  const tiers = new Map<string, SizeTier>();
  for (const p of layout.byBreakpoint[0]?.placements ?? []) {
    tiers.set(p.widgetId, p.tier);
  }
  return tiers;
};

const movedSince = (prev: readonly string[] | null, order: readonly string[]): string[] => {
  if (prev === null) {
    return [];
  }
  const prevIndex = new Map(prev.map((id, i) => [id, i]));
  return order.filter((id, i) => {
    const was = prevIndex.get(id);
    return was !== undefined && was !== i;
  });
};

/**
 * A fired recipe belongs to a widget when the widget is its anomaly stream or one of its promotion
 * targets. Recipes with neither (focus/weather overlays) belong to no single widget.
 */
const recipeTargets = (recipe: CrossDomainRecipe | undefined, widgetId: string): boolean => {
  if (recipe === undefined) {
    return false;
  }
  const c = recipe.condition;
  const a = recipe.action;
  return (
    (c.kind === 'metric_anomaly_cross_link' && c.streamKey === widgetId) ||
    (a.kind === 'promote_synthesis_card' && a.targetStreamKeys.includes(widgetId))
  );
};

const pickReason = (
  intents: boolean,
  coldStart: boolean,
  focusLocked: boolean,
  profileChanged: boolean,
): EngineReason => {
  if (intents) return 'intent';
  if (coldStart) return 'cold-start';
  if (focusLocked) return 'focus-lock';
  if (profileChanged) return 'profile';
  return 'tick';
};

interface Scored {
  readonly contexts: readonly WatchInputContext[];
  readonly inputs: readonly WidgetScoringInput[];
  readonly scored: readonly WidgetScore[];
  readonly params: WatchScoringParams;
}

const scoreRequest = (
  req: EngineTickRequest,
  profile: TuningProfile,
  resolved: ResolvedWeights,
): Scored => {
  const closed = closedDesks(profile);
  const contexts = req.watches.map((w) => fromWire(w, closed));
  const params: WatchScoringParams = {
    now: req.now,
    tickIntervalMs: req.tickIntervalMs,
    halfLifeHours: profile.intake.halfLifeHours,
    horizonLens: profile.attention.horizonLens,
  };
  const inputs = contexts.map((ctx) => watchScoringInput(ctx, params));
  const weights = coldStartWeights(req.day, resolved.profile);
  return { contexts, inputs, scored: scoreBoard(inputs, weights, req.now), params };
};

export const createEngineCore = (seed: number, initialProfile: TuningProfile): EngineCore => {
  let profile = initialProfile;
  let recipes: readonly CrossDomainRecipe[] = [];
  let intents: readonly string[] = [];
  let version = 0;
  const boards = new Map<string, BoardRecord>();

  /** Read a board and mark it most-recently-used. */
  const touch = (key: string): BoardRecord => {
    const rec = boards.get(key) ?? EMPTY_BOARD;
    boards.delete(key);
    boards.set(key, rec);
    return rec;
  };

  const store = (key: string, rec: BoardRecord): void => {
    boards.delete(key);
    boards.set(key, rec);
    while (boards.size > MAX_BOARDS) {
      const oldest = boards.keys().next().value;
      if (oldest === undefined) break;
      boards.delete(oldest);
    }
  };

  const firedFor = (s: Scored, now: number): ((widgetId: string) => readonly FiredRecipe[]) => {
    if (recipes.length === 0) {
      return () => [];
    }
    const fired = evaluateRecipes(recipes, {
      now,
      sigmaByStream: new Map(s.inputs.map((i) => [i.widgetId, Math.abs(i.deviationSigma)])),
      precipProbByWindow: new Map(),
      outdoorEventsInWindow: new Map(),
      focusWindowActive: false,
    });
    const byId = new Map(recipes.map((r) => [r.id, r]));
    return (widgetId) => fired.filter((f) => recipeTargets(byId.get(f.recipeId), widgetId));
  };

  const runTick = (req: EngineTickRequest): EngineSnapshot => {
    const board = touch(req.boardKey);
    const resolved = resolveSalienceWeights(V1_GLOBAL_WEIGHTS, profile);
    const s = scoreRequest(req, profile, resolved);
    const intentIds = new Set(intents);
    intents = [];
    version += 1;

    const sensoryStill = profile.attention.sensory === 'still';
    const budget = sensoryStill ? STILL_MOVE_BUDGET_PER_HOUR : resolved.moveBudgetPerHour;
    const startState =
      board.holdRestored === true
        ? holdRestoredLayout(board.state, req.now, budget)
        : board.state;
    const result = tick(startState, {
      scored: s.scored,
      focusLocked: req.focusLocked,
      now: req.now,
      rng: seededRng(seed + version),
      sensoryStill,
      essentialOnly: profile.attention.essentialOnlyActive,
      moveBudgetPerHour: budget,
      ...(intentIds.size > 0 ? { intentIds } : {}),
    });

    const layout = result.layout;
    const heroId = layout.heroId === '' ? null : layout.heroId;
    const ctxById = new Map(s.contexts.map((c) => [c.widgetId, c]));
    const placed = placedTiers(layout);
    const tiers: Record<string, SizeTier> = {};
    const shelvedIds: string[] = [];
    for (const id of layout.order) {
      const ctx = ctxById.get(id);
      const pinned = ctx?.pinned === true;
      const placedTier = placed.get(id) ?? 'shelved';
      const wantsShelf = placedTier === 'shelved' || ctx?.muted === true || ctx?.shelved === true;
      if (wantsShelf && !pinned && id !== heroId) {
        tiers[id] = 'shelved';
        shelvedIds.push(id);
      } else {
        tiers[id] = placedTier === 'shelved' ? 'compact' : placedTier;
      }
    }
    const shelf = new Set(shelvedIds);
    const byBreakpoint = layout.byBreakpoint.map((bp) => ({
      cols: bp.cols,
      placements: bp.placements.filter((p) => !shelf.has(p.widgetId)),
    }));

    const fired = firedFor(s, req.now);
    const decompositions: Record<string, SalienceDecomposition> = {};
    for (const w of result.decompositions) {
      decompositions[w.widgetId] = { ...w, firedRecipes: fired(w.widgetId) };
    }
    const evidence: Record<string, WatchEvidence> = {};
    for (const ctx of s.contexts) {
      evidence[ctx.widgetId] = watchEvidence(ctx, s.params);
    }

    const order = [...layout.order];
    const reason = pickReason(
      intentIds.size > 0,
      board.state.lastLayout === null,
      req.focusLocked,
      board.profileChanged,
    );
    store(req.boardKey, { state: result.state, prevOrder: order, profileChanged: false });

    return {
      version,
      computedAt: req.now,
      reason,
      order,
      heroId,
      tiers,
      shelvedIds,
      byBreakpoint,
      decompositions,
      evidence,
      movedIds: movedSince(board.prevOrder, order),
      pendingReflow: result.state.pendingReflow,
      coldStartDay: req.day,
    };
  };

  return {
    restore: (boardKey, order, tiers) => {
      const board = touch(boardKey);
      const tierByWidget = new Map<string, SizeTier>();
      for (const id of order) {
        const t = tiers[id];
        if (t !== undefined) tierByWidget.set(id, t);
      }
      store(boardKey, {
        state: {
          ...board.state,
          tierByWidget,
          // Reset dwell so a restored tier must re-earn any change; hysteresis then holds it.
          dwellByWidget: new Map(),
          pendingReflow: false,
          lastLayout: order.length > 0 ? layoutInOrder(order, tiers) : null,
        },
        prevOrder: [...order],
        profileChanged: true,
        holdRestored: true,
      });
    },
    setProfile: (p) => {
      profile = p;
      for (const [key, rec] of boards) {
        boards.set(key, { ...rec, profileChanged: true });
      }
    },
    setRecipes: (r) => {
      recipes = [...r];
    },
    submitIntent: (ids) => {
      intents = [...new Set([...intents, ...ids])];
    },
    tick: runTick,
  };
};
