/**
 * The unified History card's model (D-17, BOARD-05 layout history, TUNE-03). One list, newest first,
 * of tuning changes (the core tuning ledger), board actions (pin, mute, snooze, shelve, private and
 * their inverses) and board reorders (system `reflow` rows and the user's `restore-layout` rows).
 *
 * Each row carries the undo it offers, or null:
 * - a tuning change rolls back through `coreTuningStore.rollback` (a new ledger entry names it);
 * - a board action reverts through the board actions module (a new `revert` row points at it);
 * - only the newest reorder restores the layout it replaced (`restoreLayout` writes a
 *   `restore-layout` row). Older reorders are history, not undo targets: restoring a layout from
 *   hours ago would undo every move since.
 *
 * Undo rows themselves are never undone from here; the user makes the change again instead. Pure:
 * every input is untrusted stored data and is narrowed before it becomes an undo (T-05-26-02).
 */

import type { TuningLedgerEntry as CoreTuningLedgerEntry, SizeTier } from '@dayflow/core';
import type { BoardActionEntry, BoardActionOp } from '@dayflow/store';

/** T-05-26-03: the card never holds more than this many rows. */
export const HISTORY_MAX_ROWS = 200;

export type HistorySource = 'tuning' | 'board' | 'layout';

export type HistoryUndo =
  | { readonly kind: 'tuning-rollback'; readonly entryId: string }
  | { readonly kind: 'board-revert'; readonly entryId: string }
  | {
      readonly kind: 'layout-restore';
      readonly order: readonly string[];
      readonly tiers: Readonly<Record<string, SizeTier>>;
    };

export interface HistoryRow {
  readonly id: string;
  /** Epoch ms, or null when the stored timestamp cannot be read (those sort last). */
  readonly at: number | null;
  readonly source: HistorySource;
  readonly text: string;
  /** The ledger's own reason where the text does not carry it (engine reorders). */
  readonly detail: string | null;
  readonly undone: boolean;
  readonly undo: HistoryUndo | null;
}

/** Board ops a `revert` row can invert: each changed exactly one Watch field or one mute. */
const REVERTIBLE: ReadonlySet<BoardActionOp> = new Set<BoardActionOp>([
  'pin',
  'unpin',
  'mute',
  'unmute',
  'snooze',
  'unsnooze',
  'shelve',
  'unshelve',
  'private',
  'unprivate',
]);

const TIERS: ReadonlySet<string> = new Set(['hero', 'primary', 'standard', 'compact', 'shelved']);

const UNDONE_SUFFIX = ' (undone)';

const parseAt = (iso: string): number | null => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
};

interface Layout {
  readonly order: readonly string[];
  readonly tiers: Readonly<Record<string, SizeTier>>;
}

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** Narrow a stored `{ order, tiers }` layout; anything malformed is not restorable. */
const readLayout = (x: unknown): Layout | null => {
  if (!isRecord(x)) return null;
  const { order, tiers } = x;
  if (!Array.isArray(order) || order.length === 0) return null;
  if (!order.every((id): id is string => typeof id === 'string')) return null;
  if (!isRecord(tiers)) return null;
  const entries = Object.entries(tiers);
  if (!entries.every(([, tier]) => typeof tier === 'string' && TIERS.has(tier))) return null;
  return { order, tiers: Object.fromEntries(entries) as Record<string, SizeTier> };
};

const sameOrder = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * Replace every occurrence of every name with `mask`, longest names first so "World news" is
 * masked whole before "World". Used for the Privacy Curtain (T-05-26-04).
 */
export const maskNames = (text: string, names: readonly string[], mask: string): string => {
  const sorted = [...new Set(names)]
    .filter((n) => n.length > 0)
    .sort((a, b) => b.length - a.length);
  return sorted.reduce((acc, name) => acc.split(name).join(mask), text);
};

const byNewest = (a: HistoryRow, b: HistoryRow): number => {
  if (a.at === null || b.at === null) {
    if (a.at === b.at) return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
    return a.at === null ? 1 : -1;
  }
  return b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
};

const tuningRows = (
  tuning: readonly CoreTuningLedgerEntry[],
  redact: (text: string) => string,
): HistoryRow[] => {
  const undoneIds = new Set(
    tuning.flatMap((e) => (e.revertedByEntryId !== undefined ? [e.revertedByEntryId] : [])),
  );
  return tuning.map((e): HistoryRow => {
    const undone = undoneIds.has(e.id);
    const isUndo = e.revertedByEntryId !== undefined;
    return {
      id: e.id,
      at: parseAt(e.createdAt),
      source: 'tuning',
      text: `${redact(e.reason)}${undone ? UNDONE_SUFFIX : ''}`,
      detail: null,
      undone,
      undo: undone || isUndo ? null : { kind: 'tuning-rollback', entryId: e.id },
    };
  });
};

const boardRows = (
  board: readonly BoardActionEntry[],
  names: (id: string) => string,
  redact: (text: string) => string,
): HistoryRow[] => {
  const undoneIds = new Set<string>();
  for (const e of board) {
    if (e.op === 'revert' && e.revertedByEntryId !== undefined) undoneIds.add(e.revertedByEntryId);
  }
  const at = (e: BoardActionEntry): number | null => parseAt(e.createdAt);
  const restores = board.flatMap((e) => {
    const layout = e.op === 'restore-layout' ? readLayout(e.after) : null;
    return layout === null ? [] : [{ at: at(e), order: layout.order }];
  });
  // The newest reflow is the only one Undo can restore.
  const newestReflow = board
    .filter((e) => e.op === 'reflow')
    .reduce<BoardActionEntry | null>((best, e) => {
      if (best === null) return e;
      const a = at(e) ?? Number.NEGATIVE_INFINITY;
      const b = at(best) ?? Number.NEGATIVE_INFINITY;
      return a > b || (a === b && e.id > best.id) ? e : best;
    }, null);

  return board.map((e): HistoryRow => {
    const when = at(e);
    if (e.op === 'reflow') {
      const before = readLayout(e.before);
      // A later restore that put this reorder's prior layout back undid it.
      const undone =
        before !== null &&
        restores.some(
          (r) => r.at !== null && when !== null && r.at >= when && sameOrder(r.order, before.order),
        );
      const restorable = !undone && before !== null && e.id === newestReflow?.id;
      return {
        id: e.id,
        at: when,
        source: 'layout',
        text: `The board moved ${names(e.widgetId)}${undone ? UNDONE_SUFFIX : ''}`,
        detail: redact(e.reason),
        undone,
        undo: restorable
          ? { kind: 'layout-restore', order: before.order, tiers: before.tiers }
          : null,
      };
    }
    const undone = e.op !== 'revert' && (e.revertedByEntryId !== undefined || undoneIds.has(e.id));
    const revertible = !undone && e.actor === 'user' && REVERTIBLE.has(e.op);
    return {
      id: e.id,
      at: when,
      source: e.op === 'restore-layout' ? 'layout' : 'board',
      text: `${redact(e.reason)}${undone ? UNDONE_SUFFIX : ''}`,
      detail: null,
      undone,
      undo: revertible ? { kind: 'board-revert', entryId: e.id } : null,
    };
  });
};

const identity = (text: string): string => text;

/**
 * Merge the tuning ledger and the board ledger into one newest-first list of at most
 * `HISTORY_MAX_ROWS`. `names` names a Watch for reorder rows; `redact` runs over every stored text
 * (the curtain masks every Watch name with it).
 */
export const mergeHistory = (
  tuning: readonly CoreTuningLedgerEntry[],
  board: readonly BoardActionEntry[],
  names: (id: string) => string,
  redact: (text: string) => string = identity,
): readonly HistoryRow[] =>
  [...tuningRows(tuning, redact), ...boardRows(board, names, redact)]
    .sort(byNewest)
    .slice(0, HISTORY_MAX_ROWS);
