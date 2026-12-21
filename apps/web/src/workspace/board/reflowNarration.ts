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
  const phrase = movePhrase(move, next);
  const others = othersClause(next.movedIds.length);
  return {
    kind: 'first',
    text: `Your board reordered itself: ${names(move.id)} ${phrase}${others}.`,
    targetId: move.id,
  };
};
