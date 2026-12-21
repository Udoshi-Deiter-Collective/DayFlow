/**
 * First-reflow narration model (BOARD-09, PRD §12.3) and the quiet "Board updated" chip that
 * follows it (BOARD-05 layout undo). Pure: the component feeds it the previous and next engine
 * snapshots of the same board and renders whatever it returns.
 *
 * Only the engine's own reorders speak. Cold start, focus-lock releases, user intents and tuning
 * changes are caused by the user (or are the board's first placement) and are never narrated.
 * A snapshot with no hero (the one tick after a scenario switch, 05-13) or with a different set of
 * Watches than the previous one (a board switch or a candidate change) is not a reorder either.
 */

import type { SizeTier } from '@dayflow/core';
import type { CalmState } from '../engine/calmState';
import type { EngineSnapshot } from '../engine/protocol';
import { biggestMove, isSystemReorder, movePhrase, othersClause } from '../engine/reorder';

export interface LayoutUndo {
  readonly order: readonly string[];
  readonly tiers: Readonly<Record<string, SizeTier>>;
}

export type NarrationModel =
  | { readonly kind: 'first'; readonly text: string; readonly targetId: string }
  | { readonly kind: 'chip'; readonly text: string; readonly undo: LayoutUndo }
  | null;

export interface NarrationFlags {
  readonly firstReflowSeen: boolean;
}

export const CHIP_TEXT = 'Board updated';

const sameMembers = (a: readonly string[], b: readonly string[]): boolean => {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
};

export const narrationFor = (
  prev: EngineSnapshot | null,
  next: EngineSnapshot,
  flags: NarrationFlags,
  names: (id: string) => string,
): NarrationModel => {
  if (prev === null || next.version <= prev.version) return null;
  if (!isSystemReorder(next.reason) || next.movedIds.length === 0) return null;
  if (next.heroId === null || !sameMembers(prev.order, next.order)) return null;
  const move = biggestMove(prev.order, next.order, next.movedIds);
  if (move === null) return null;
  if (flags.firstReflowSeen) {
    return { kind: 'chip', text: CHIP_TEXT, undo: { order: prev.order, tiers: prev.tiers } };
  }
  const phrase = movePhrase(move, next, prev);
  const others = othersClause(next.movedIds.length);
  return {
    kind: 'first',
    text: `Your board reordered itself: ${names(move.id)} ${phrase}${others}.`,
    targetId: move.id,
  };
};

// --- The live tracker: one per engine port, shared by every mounted view -----------------------

/**
 * How long the quiet "Board updated · Undo" chip stays (D-17's 30 s undo window). A later reorder
 * replaces it; a board switch removes it.
 */
export const CHIP_TTL_MS = 30_000;

/** The slice of the live port the tracker reads. */
export interface ReflowSource {
  subscribe(listener: () => void): () => void;
  getSnapshot(): EngineSnapshot | null;
  restoreLayout(order: readonly string[], tiers: Readonly<Record<string, SizeTier>>): void;
}

export interface ReflowTrackerDeps {
  readonly source: ReflowSource;
  /** The port's first-reflow flag; null narrates nothing first-time (chips only). */
  readonly calm: CalmState | null;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
}

export interface ReflowTracker {
  /** The narration on screen now; stable between changes (a `useSyncExternalStore` source). */
  getModel(): NarrationModel;
  subscribe(listener: () => void): () => void;
  /** Display names for the narration text; the view keeps it current. */
  setNames(names: (id: string) => string): void;
  /** Close what is shown. Closing the first narration marks it seen for this profile. */
  dismiss(): void;
  /** Restore the layout from before the chip's reorder (BOARD-05). False when there is none. */
  undo(): boolean;
  dispose(): void;
}

export const createReflowTracker = (deps: ReflowTrackerDeps): ReflowTracker => {
  const listeners = new Set<() => void>();
  let names: (id: string) => string = (id) => id;
  let model: NarrationModel = null;
  let prev: EngineSnapshot | null = deps.source.getSnapshot();
  let chipTimer: unknown = null;

  const emit = (): void => {
    for (const fn of [...listeners]) fn();
  };

  const clearChipTimer = (): void => {
    if (chipTimer !== null) deps.clearTimer(chipTimer);
    chipTimer = null;
  };

  const show = (next: NarrationModel): void => {
    if (next === model) return;
    clearChipTimer();
    model = next;
    if (next?.kind === 'chip') {
      chipTimer = deps.setTimer(() => {
        chipTimer = null;
        if (model?.kind === 'chip') show(null);
      }, CHIP_TTL_MS);
    }
    emit();
  };

  const onPort = (): void => {
    const snap = deps.source.getSnapshot();
    if (snap === null || snap === prev) return;
    const firstReflowSeen = deps.calm?.firstReflowSeen() ?? true;
    const next = narrationFor(prev, snap, { firstReflowSeen }, names);
    prev = snap;
    if (next !== null) show(next);
    // A quiet tick keeps the chip for its 30 s (a tick can follow a reorder within a second); a
    // board switch or a change of Watches makes its layout stale, so it goes. The first narration
    // waits for the user either way.
    else if (model?.kind === 'chip' && !sameMembers(model.undo.order, snap.order)) show(null);
  };

  const unsubscribe = deps.source.subscribe(onPort);

  return {
    getModel: () => model,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    setNames: (next) => {
      names = next;
    },
    dismiss: () => {
      if (model?.kind === 'first') deps.calm?.markFirstReflowSeen();
      show(null);
    },
    undo: () => {
      if (model?.kind !== 'chip') return false;
      const { order, tiers } = model.undo;
      show(null);
      deps.source.restoreLayout(order, tiers);
      return true;
    },
    dispose: () => {
      unsubscribe();
      clearChipTimer();
      listeners.clear();
    },
  };
};
