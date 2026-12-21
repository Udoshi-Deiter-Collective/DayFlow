/**
 * The Why overlay and Why popover stores (BOARD-03/04, D-14/D-15, DF-042).
 *
 * `whyOverlayStore` wraps the pure `whyOverlayReducer` (05-07) with the keyboard's two ways in:
 * holding `?` shows the board-wide overlay until the key is let go (mode 'hold'), and `W` latches
 * it open until `W` or Escape (mode 'latched'). `whyPopoverStore` holds the one Watch whose Why
 * popover is open. Both are React-free module singletons, so the action handlers, the shortcut
 * switch, the tile and node badges and the lazily loaded overlay and popover all share one state.
 *
 * While either is open the board does not move: the ADR-0014 freeze reasons 'why-overlay' /
 * 'why-popover' stop the Orbit's ambient motion, and the engine's focus lock holds reflow through
 * `setExpanded`. The engine flag is a single boolean that the widget spread also sets, so the hold
 * is shared here: releasing the last Why hold re-sends `true` while an outside hold (the spread's
 * 'spread' freeze reason) is still on, and `reassert()` puts the hold back after the spread closes.
 *
 * The overlay's rows are computed once from the board in salience order (`whyRowsFor`) and pushed
 * in with `setRows`, so the panel and the per-widget badges in Grid and Orbit read the same ranks.
 */

import type { ScoreTerm } from '@dayflow/core';
import {
  INITIAL_WHY_OVERLAY,
  type SalienceDecomposition,
  TERM_LABELS,
  type WhyOverlayEvent,
  type WhyOverlayState,
  whyOverlayReducer,
} from '@dayflow/ui';
import { useSyncExternalStore } from 'react';
import { motionFreeze } from '../orbit/motionFreeze';

type Listener = () => void;

/* ------------------------------------------------------------------------------------------------
 * Rows: rank, score and the dominant term per widget, in salience order
 * ---------------------------------------------------------------------------------------------- */

/** The fields of a ranked entry the overlay reads (a `RankedWatchEntry` satisfies it). */
export interface WhyRowSource {
  readonly watch: { readonly id: string; readonly name: string };
  readonly rankItem: {
    readonly salienceScore: number;
    readonly decomposition?: SalienceDecomposition | undefined;
  };
}

export interface WhyRow {
  readonly id: string;
  /** 1-based position in salience order. */
  readonly rank: number;
  readonly name: string;
  readonly score: number;
  /** The term with the largest |contribution|, or null (override, sample, stub, all noise). */
  readonly dominant: ScoreTerm | null;
  /** Plain words: "mostly Surprise", "pinned by you", "sample: placed by its template". */
  readonly reason: string;
  /** The short badge text: the dominant term's label, or the override / sample / simple word. */
  readonly badge: string;
}

/**
 * Core's `SALIENCE_TERM_ORDER`, restated so this eager module stays free of `@dayflow/core` runtime
 * code (the engine and core load in their own chunk). The unit test pins the tie-break order.
 */
const TERM_ORDER: readonly ScoreTerm[] = ['D', 'H', 'A', 'V', 'F', 'N', 'Q'];

/** Same noise floor as `describePlacement`: smaller contributions are not a reason worth naming. */
const MIN_CONTRIBUTION = 0.02;

const OVERRIDE_REASON: Readonly<Record<'pin' | 'mute' | 'snooze', string>> = {
  pin: 'pinned by you',
  mute: 'muted by you',
  snooze: 'snoozed by you',
};
const OVERRIDE_BADGE: Readonly<Record<'pin' | 'mute' | 'snooze', string>> = {
  pin: 'Pinned',
  mute: 'Muted',
  snooze: 'Snoozed',
};

const SAMPLE_REASON = 'sample: placed by its template';
const SIMPLE_REASON = 'simple order';

/** The largest-|contribution| term (ties: the fixed summation order), or null below the floor. */
export const dominantTermOf = (d: SalienceDecomposition | undefined): ScoreTerm | null => {
  if (d === undefined) return null;
  let best: { term: ScoreTerm; size: number } | null = null;
  for (const t of d.decomposition) {
    const size = Math.abs(t.contribution);
    if (!Number.isFinite(size) || size < MIN_CONTRIBUTION) continue;
    if (
      best === null ||
      size > best.size ||
      (size === best.size && TERM_ORDER.indexOf(t.term) < TERM_ORDER.indexOf(best.term))
    ) {
      best = { term: t.term, size };
    }
  }
  return best?.term ?? null;
};

export interface WhyRowOptions {
  /** Samples never claim a deviation (R3, T-05-22-02): they are described by their template. */
  readonly isSample?: (id: string) => boolean;
}

/** Entries in salience order → one overlay row each (rank = position + 1). Pure. */
export const whyRowsFor = (
  entries: readonly WhyRowSource[],
  opts: WhyRowOptions = {},
): readonly WhyRow[] =>
  entries.map((entry, index): WhyRow => {
    const { id, name } = entry.watch;
    const d = entry.rankItem.decomposition;
    const base = { id, rank: index + 1, name, score: entry.rankItem.salienceScore };
    const override = d?.overrideApplied;
    if (override !== undefined) {
      return {
        ...base,
        dominant: null,
        reason: OVERRIDE_REASON[override],
        badge: OVERRIDE_BADGE[override],
      };
    }
    if (opts.isSample?.(id) === true) {
      return { ...base, dominant: null, reason: SAMPLE_REASON, badge: 'Sample' };
    }
    const dominant = dominantTermOf(d);
    if (dominant === null) {
      return {
        ...base,
        dominant: null,
        reason: d === undefined ? SIMPLE_REASON : 'steady',
        badge: d === undefined ? 'Simple' : 'Steady',
      };
    }
    const label = TERM_LABELS[dominant];
    return { ...base, dominant, reason: `mostly ${label}`, badge: label };
  });

const formatScore = (score: number): string => (Number.isFinite(score) ? score.toFixed(2) : '—');

/** "1. World news — score 0.73 — mostly Surprise" */
export const whyRowText = (row: WhyRow): string =>
  `${row.rank}. ${row.name} — score ${formatScore(row.score)} — ${row.reason}`;

/* ------------------------------------------------------------------------------------------------
 * The shared engine hold (focus lock through setExpanded)
 * ---------------------------------------------------------------------------------------------- */

/** The engine port's one method the hold needs (`LiveBoardEnginePort` satisfies it). */
export interface ExpandSink {
  setExpanded(expanded: boolean): void;
}

export type WhyHoldReason = 'overlay' | 'popover';

export interface ExpandHold {
  /** Attach the live engine port (null detaches; a detached port is released). */
  bind(sink: ExpandSink | null): void;
  set(reason: WhyHoldReason, on: boolean): void;
  /** True while any Why surface holds the board. */
  active(): boolean;
  /** Re-send the hold (after an outside surface, the spread, released the shared flag). */
  reassert(): void;
}

/** `externalHold`: another surface still holds the engine flag (the spread), so never release it. */
export const createExpandHold = (externalHold: () => boolean): ExpandHold => {
  let sink: ExpandSink | null = null;
  const holds = new Set<WhyHoldReason>();
  const send = (): void => {
    sink?.setExpanded(holds.size > 0 || externalHold());
  };
  return {
    bind(next) {
      if (next === sink) return;
      if (sink !== null && holds.size > 0) sink.setExpanded(externalHold());
      sink = next;
      if (holds.size > 0) send();
    },
    set(reason, on) {
      if (holds.has(reason) === on) return;
      if (on) holds.add(reason);
      else holds.delete(reason);
      send();
    },
    active: () => holds.size > 0,
    reassert() {
      if (holds.size > 0) send();
    },
  };
};

/* ------------------------------------------------------------------------------------------------
 * The overlay store
 * ---------------------------------------------------------------------------------------------- */

export type WhyOverlayMode = 'hold' | 'latched' | null;

export interface WhyOverlaySnapshot {
  readonly state: WhyOverlayState;
  readonly mode: WhyOverlayMode;
  readonly rows: readonly WhyRow[];
  readonly byId: ReadonlyMap<string, WhyRow>;
}

export interface WhyOverlayStore {
  /** `?` keydown: open in hold mode (a no-op while open, so key repeat changes nothing). */
  hold(): void;
  /** `?` keyup: close, only in hold mode. */
  release(): void;
  /** `W`: latch open, or close when already latched. A held overlay becomes latched. */
  latch(): void;
  /** Escape: close in any mode. */
  close(): void;
  next(): void;
  prev(): void;
  setCount(count: number): void;
  setRows(rows: readonly WhyRow[]): void;
  setPrivacy(on: boolean): void;
  /** Register the live engine port at mount (null at unmount). */
  bindEngine(sink: ExpandSink | null): void;
  subscribe(fn: Listener): () => void;
  getSnapshot(): WhyOverlaySnapshot;
}

export interface WhyOverlayStoreDeps {
  readonly hold: ExpandHold;
  /** ADR-0014 freeze; defaults to the shared store's 'why-overlay' reason. */
  readonly freeze?: (on: boolean) => void;
}

const EMPTY_ROWS: readonly WhyRow[] = Object.freeze([]);

export const createWhyOverlayStore = (deps: WhyOverlayStoreDeps): WhyOverlayStore => {
  const freeze = deps.freeze ?? ((on: boolean) => motionFreeze.set('why-overlay', on));
  const listeners = new Set<Listener>();
  let snapshot: WhyOverlaySnapshot = {
    state: INITIAL_WHY_OVERLAY,
    mode: null,
    rows: EMPTY_ROWS,
    byId: new Map(),
  };

  const commit = (next: WhyOverlaySnapshot): void => {
    if (
      next.state === snapshot.state &&
      next.mode === snapshot.mode &&
      next.rows === snapshot.rows
    ) {
      return;
    }
    const wasOpen = snapshot.state.open;
    snapshot = next;
    if (wasOpen !== next.state.open) {
      freeze(next.state.open);
      deps.hold.set('overlay', next.state.open);
    }
    for (const fn of [...listeners]) fn();
  };

  const apply = (event: WhyOverlayEvent, mode: WhyOverlayMode = snapshot.mode): void => {
    const state = whyOverlayReducer(snapshot.state, event);
    commit({ ...snapshot, state, mode: state.open ? mode : null });
  };

  return {
    hold() {
      if (snapshot.state.open) return;
      apply({ type: 'toggle' }, 'hold');
    },
    release() {
      if (snapshot.mode !== 'hold') return;
      apply({ type: 'escape' });
    },
    latch() {
      if (snapshot.mode === 'latched') {
        apply({ type: 'escape' });
      } else if (snapshot.state.open) {
        commit({ ...snapshot, mode: 'latched' });
      } else {
        apply({ type: 'toggle' }, 'latched');
      }
    },
    close() {
      apply({ type: 'escape' });
    },
    next() {
      apply({ type: 'next' });
    },
    prev() {
      apply({ type: 'prev' });
    },
    setCount(count) {
      apply({ type: 'set-count', count });
    },
    setRows(rows) {
      if (rows === snapshot.rows) return;
      const state = whyOverlayReducer(snapshot.state, { type: 'set-count', count: rows.length });
      commit({ ...snapshot, state, rows, byId: new Map(rows.map((r) => [r.id, r] as const)) });
    },
    setPrivacy(on) {
      apply({ type: on ? 'privacy-on' : 'privacy-off' });
    },
    bindEngine(sink) {
      deps.hold.bind(sink);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    getSnapshot: () => snapshot,
  };
};

/* ------------------------------------------------------------------------------------------------
 * The popover store: the one Watch whose Why popover is open
 * ---------------------------------------------------------------------------------------------- */

export interface WhyPopoverStore {
  open(watchId: string): void;
  close(): void;
  subscribe(fn: Listener): () => void;
  getSnapshot(): string | null;
}

export interface WhyPopoverStoreDeps {
  readonly hold: ExpandHold;
  readonly freeze?: (on: boolean) => void;
}

export const createWhyPopoverStore = (deps: WhyPopoverStoreDeps): WhyPopoverStore => {
  const freeze = deps.freeze ?? ((on: boolean) => motionFreeze.set('why-popover', on));
  const listeners = new Set<Listener>();
  let target: string | null = null;
  const set = (next: string | null): void => {
    if (next === target) return;
    const wasOpen = target !== null;
    target = next;
    if (wasOpen !== (next !== null)) {
      freeze(next !== null);
      deps.hold.set('popover', next !== null);
    }
    for (const fn of [...listeners]) fn();
  };
  return {
    open: (watchId) => set(watchId),
    close: () => set(null),
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    getSnapshot: () => target,
  };
};

/* ------------------------------------------------------------------------------------------------
 * Singletons and hooks
 * ---------------------------------------------------------------------------------------------- */

/** The spread sets the same engine flag; while it is open a Why close must not release it. */
const spreadHolds = (): boolean => motionFreeze.reasons().includes('spread');

export const whyExpandHold: ExpandHold = createExpandHold(spreadHolds);
export const whyOverlayStore: WhyOverlayStore = createWhyOverlayStore({ hold: whyExpandHold });
export const whyPopoverStore: WhyPopoverStore = createWhyPopoverStore({ hold: whyExpandHold });

/** The overlay's state, mode and rows (badges and the panel read the same snapshot). */
export const useWhyOverlay = (): WhyOverlaySnapshot =>
  useSyncExternalStore(
    whyOverlayStore.subscribe,
    whyOverlayStore.getSnapshot,
    whyOverlayStore.getSnapshot,
  );

/** The Watch whose Why popover is open, or null. */
export const useWhyPopoverTarget = (): string | null =>
  useSyncExternalStore(
    whyPopoverStore.subscribe,
    whyPopoverStore.getSnapshot,
    whyPopoverStore.getSnapshot,
  );
