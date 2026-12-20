/**
 * The engine worker wire protocol (05-RESEARCH Pattern 2 / D-27).
 *
 * Everything here crosses `postMessage`, so every shape is structured-clone safe: plain arrays and
 * records only, never a `Map`/`Set`/function. The core's `WatchInputContext.hourlyCounts` is a
 * `ReadonlyMap`, so on the wire it travels as `[epochHour, count]` pairs and the engine core rebuilds
 * the map inside the worker.
 *
 * A snapshot carries everything the board needs to render, explain (Why) and narrate (live region)
 * without recomputing: the salience order, the one hero, tiers, the shelf, per-breakpoint
 * placements, per-widget decompositions with fired recipes, plain-language evidence, the ids that
 * moved since the previous snapshot of the same board, and the reason the snapshot exists.
 */

import type {
  CrossDomainRecipe,
  Layout,
  SizeTier,
  TuningProfile,
  WatchEvidence,
  WatchInputContext,
} from '@dayflow/core';
import type { SalienceDecomposition } from '@dayflow/ui';

/**
 * Why this snapshot was computed. Precedence when several apply on one tick:
 * intent > cold-start > focus-lock > profile > tick.
 */
export type EngineReason = 'cold-start' | 'tick' | 'intent' | 'focus-lock' | 'profile';

/**
 * One Watch on the wire. `hourlyCounts` is `[epochHour, storyCount]` pairs. `desk` is the desk the
 * Watch reads (`null` for weather-day and sample Watches); the engine core uses it to close the
 * Source Faucet when the tuning profile gates `desk:<desk>`.
 */
export type WireWatchContext = Omit<WatchInputContext, 'hourlyCounts'> & {
  readonly hourlyCounts: readonly (readonly [number, number])[];
  readonly desk: string | null;
};

/** One tick of one board (a scenario is its own board, research Pattern 4). */
export interface EngineTickRequest {
  readonly boardKey: string;
  /** Injected epoch ms; the engine never reads a clock (DF-014). */
  readonly now: number;
  /** Days since first launch, for the cold-start weight schedule. */
  readonly day: number;
  readonly tickIntervalMs: number;
  readonly focusLocked: boolean;
  readonly watches: readonly WireWatchContext[];
}

export interface EngineSnapshot {
  /** Monotonic across every board the engine serves; a higher version is always newer. */
  readonly version: number;
  readonly computedAt: number;
  readonly reason: EngineReason;
  /** Salience order = DOM/a11y traversal order (C2). Includes shelved ids. */
  readonly order: readonly string[];
  readonly heroId: string | null;
  readonly tiers: Readonly<Record<string, SizeTier>>;
  readonly shelvedIds: readonly string[];
  /** Grid placements for the visible (non-shelved) widgets at each breakpoint. */
  readonly byBreakpoint: Layout['byBreakpoint'];
  readonly decompositions: Readonly<Record<string, SalienceDecomposition>>;
  readonly evidence: Readonly<Record<string, WatchEvidence>>;
  /** Ids whose index changed against the previous snapshot of the same board. */
  readonly movedIds: readonly string[];
  readonly pendingReflow: boolean;
  readonly coldStartDay: number;
}

export type EngineRequest =
  | {
      readonly id: number;
      readonly type: 'init';
      readonly seed: number;
      readonly profile: TuningProfile;
    }
  | { readonly id: number; readonly type: 'tick'; readonly req: EngineTickRequest }
  | { readonly id: number; readonly type: 'intent'; readonly widgetIds: readonly string[] }
  | { readonly id: number; readonly type: 'profile'; readonly profile: TuningProfile }
  | {
      readonly id: number;
      readonly type: 'recipes';
      readonly recipes: readonly CrossDomainRecipe[];
    }
  | {
      readonly id: number;
      readonly type: 'restore';
      readonly boardKey: string;
      readonly order: readonly string[];
      readonly tiers: Readonly<Record<string, SizeTier>>;
    };

export type EngineRequestType = EngineRequest['type'];

export interface EngineResponse {
  readonly id: number;
  readonly snapshot?: EngineSnapshot;
  readonly ok?: true;
  readonly error?: string;
}
