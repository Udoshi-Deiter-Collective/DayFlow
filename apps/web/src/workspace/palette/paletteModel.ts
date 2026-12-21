/**
 * ⌘K palette state (D-18, BOARD-07). Pure: no React, no DOM. The dialog owns the input and the
 * listbox; this module owns the query, the ranked rows (the in-house `rankActions` matcher) and the
 * active row, and maps palette keys to a move, a run, or a close.
 *
 * Rows that need a target are disabled while no Watch is focused (`aria-disabled`, skipped by the
 * arrows). They read "(focused watch)" and never the Watch's name (T-05-17-02).
 */

import { type ActionDescriptor, rankActions } from '@dayflow/ui';

/**
 * Rendering cap (T-05-17-03). The registry is code-defined, so this only bounds future growth; it
 * stays above the registry size so an empty query lists every action (BOARD-07 parity).
 */
export const PALETTE_MAX_ROWS = 100;

export interface PaletteRow<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly group: ActionDescriptor['group'];
  readonly keys?: string;
  readonly needsTarget: boolean;
  readonly disabled: boolean;
}

export interface PaletteState<Id extends string = string> {
  readonly actions: readonly ActionDescriptor<Id>[];
  readonly focusedId: string | null;
  readonly query: string;
  readonly rows: readonly PaletteRow<Id>[];
  /** Index into `rows` of the active (enabled) row; -1 when no row can run. */
  readonly active: number;
}

export type PaletteMove = 'next' | 'prev' | 'first' | 'last';

export type PaletteEvent =
  | { readonly type: 'query'; readonly query: string }
  | { readonly type: 'move'; readonly to: PaletteMove }
  | { readonly type: 'pick'; readonly index: number }
  | { readonly type: 'focused'; readonly focusedId: string | null };

/** What a key press in the palette means. `blocked`: only rows needing a focused Watch match. */
export type PaletteKeyResult<Id extends string = string> =
  | { readonly event: PaletteEvent }
  | { readonly run: Id }
  | { readonly blocked: Id }
  | { readonly close: true }
  | null;

/** The row text: targeted actions say they act on the focused watch. */
export function rowLabel(action: ActionDescriptor): string {
  if (!action.needsTarget || /\bfocused\b/i.test(action.label)) return action.label;
  return `${action.label} (focused watch)`;
}

/** `⌘K` reads `Ctrl K` off Apple platforms; single keys are shown as registered. */
export function displayKeys(keys: string, apple: boolean): string {
  if (apple) return keys;
  return keys.replace(/⌘\s*/g, 'Ctrl ');
}

function buildRows<Id extends string>(
  actions: readonly ActionDescriptor<Id>[],
  query: string,
  focusedId: string | null,
): readonly PaletteRow<Id>[] {
  return rankActions(query, actions, PALETTE_MAX_ROWS).map((action) => ({
    id: action.id,
    label: rowLabel(action),
    group: action.group,
    ...(action.keys !== undefined ? { keys: action.keys } : {}),
    needsTarget: action.needsTarget,
    disabled: action.needsTarget && focusedId === null,
  }));
}

const firstEnabled = <Id extends string>(rows: readonly PaletteRow<Id>[]): number =>
  rows.findIndex((row) => !row.disabled);

/** The next enabled row from `from` in direction `step`, wrapping; `from` itself when none. */
function stepEnabled<Id extends string>(
  rows: readonly PaletteRow<Id>[],
  from: number,
  step: 1 | -1,
): number {
  const n = rows.length;
  for (let i = 1; i <= n; i += 1) {
    const index = (((from + step * i) % n) + n) % n;
    if (rows[index]?.disabled === false) return index;
  }
  return from;
}

function withRows<Id extends string>(
  state: PaletteState<Id>,
  query: string,
  focusedId: string | null,
): PaletteState<Id> {
  const rows = buildRows(state.actions, query, focusedId);
  // Keep the active action when it is still listed and enabled (a focus change mid-query).
  const keepId = state.rows[state.active]?.id;
  const kept = keepId === undefined ? -1 : rows.findIndex((r) => r.id === keepId && !r.disabled);
  const active = query === state.query && kept >= 0 ? kept : firstEnabled(rows);
  return { ...state, query, focusedId, rows, active };
}

export function initialPaletteState<Id extends string>(
  actions: readonly ActionDescriptor<Id>[],
  focusedId: string | null,
): PaletteState<Id> {
  const rows = buildRows(actions, '', focusedId);
  return { actions, focusedId, query: '', rows, active: firstEnabled(rows) };
}

export const paletteReducer = <Id extends string>(
  state: PaletteState<Id>,
  event: PaletteEvent,
): PaletteState<Id> => {
  switch (event.type) {
    case 'query':
      return event.query === state.query ? state : withRows(state, event.query, state.focusedId);
    case 'focused':
      return event.focusedId === state.focusedId
        ? state
        : withRows(state, state.query, event.focusedId);
    case 'pick': {
      const row = state.rows[event.index];
      return row === undefined || row.disabled || event.index === state.active
        ? state
        : { ...state, active: event.index };
    }
    case 'move': {
      if (state.active < 0) return state;
      const { rows } = state;
      const next =
        event.to === 'next'
          ? stepEnabled(rows, state.active, 1)
          : event.to === 'prev'
            ? stepEnabled(rows, state.active, -1)
            : event.to === 'first'
              ? firstEnabled(rows)
              : rows.length - 1 - [...rows].reverse().findIndex((r) => !r.disabled);
      return next === state.active ? state : { ...state, active: next };
    }
  }
};

const MOVE_KEYS: Readonly<Record<string, PaletteMove>> = {
  ArrowDown: 'next',
  ArrowUp: 'prev',
  Home: 'first',
  End: 'last',
};

/** Map a key pressed in the palette input to what it does; null when the input should handle it. */
export function paletteKey<Id extends string>(
  state: PaletteState<Id>,
  key: string,
): PaletteKeyResult<Id> {
  if (key === 'Escape') return { close: true };
  if (key === 'Enter') {
    const row = state.rows[state.active];
    if (row !== undefined && !row.disabled) return { run: row.id };
    const blocked = state.rows.find((r) => r.disabled);
    return blocked === undefined ? null : { blocked: blocked.id };
  }
  const to = Object.hasOwn(MOVE_KEYS, key) ? MOVE_KEYS[key] : undefined;
  return to === undefined ? null : { event: { type: 'move', to } };
}
