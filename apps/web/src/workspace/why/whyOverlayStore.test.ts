import { SALIENCE_TERM_ORDER } from '@dayflow/core';
import type { SalienceDecomposition } from '@dayflow/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { motionFreeze } from '../orbit/motionFreeze';
import {
  createExpandHold,
  createWhyOverlayStore,
  createWhyPopoverStore,
  dominantTermOf,
  type WhyRowSource,
  whyRowsFor,
  whyRowText,
} from './whyOverlayStore';

afterEach(() => {
  motionFreeze.reset();
});

const decomposition = (
  contributions: Partial<Record<'D' | 'H' | 'A' | 'V' | 'F' | 'N' | 'Q', number>>,
  overrideApplied?: 'pin' | 'mute' | 'snooze',
): SalienceDecomposition => ({
  widgetId: 'x',
  score: 0.5,
  tier: 'standard',
  decomposition: Object.entries(contributions).map(([term, contribution]) => ({
    term: term as 'D',
    weight: 1,
    value: contribution,
    contribution,
  })),
  firedRecipes: [],
  ...(overrideApplied !== undefined ? { overrideApplied } : {}),
});

const row = (
  id: string,
  score: number,
  d?: SalienceDecomposition,
  name = id.toUpperCase(),
): WhyRowSource => ({
  watch: { id, name },
  rankItem: { salienceScore: score, ...(d !== undefined ? { decomposition: d } : {}) },
});

function setup(external = false) {
  const sink = { setExpanded: vi.fn<(v: boolean) => void>() };
  const hold = createExpandHold(() => external);
  hold.bind(sink);
  const store = createWhyOverlayStore({ hold });
  return { sink, hold, store };
}

describe('whyOverlayStore: ? hold, W latch, Escape (BOARD-04, DF-042)', () => {
  it('hold() opens in hold mode; release() closes it', () => {
    const { store } = setup();
    store.hold();
    expect(store.getSnapshot().state.open).toBe(true);
    expect(store.getSnapshot().mode).toBe('hold');
    store.release();
    expect(store.getSnapshot().state.open).toBe(false);
    expect(store.getSnapshot().mode).toBeNull();
  });

  it('hold() while already open is a no-op (key repeat)', () => {
    const { store } = setup();
    store.hold();
    const snap = store.getSnapshot();
    store.hold();
    expect(store.getSnapshot()).toBe(snap);
  });

  it('latch() toggles the latched mode; release() does nothing while latched', () => {
    const { store } = setup();
    store.latch();
    expect(store.getSnapshot().mode).toBe('latched');
    store.release();
    expect(store.getSnapshot().state.open).toBe(true);
    store.latch();
    expect(store.getSnapshot().state.open).toBe(false);
    expect(store.getSnapshot().mode).toBeNull();
  });

  it('W while ? is held latches it, so letting go of ? keeps it open', () => {
    const { store } = setup();
    store.hold();
    store.latch();
    expect(store.getSnapshot().mode).toBe('latched');
    store.release();
    expect(store.getSnapshot().state.open).toBe(true);
  });

  it('close() (Escape) closes in either mode and is a no-op when closed', () => {
    const { store } = setup();
    store.hold();
    store.close();
    expect(store.getSnapshot().state.open).toBe(false);
    store.latch();
    store.close();
    expect(store.getSnapshot().state.open).toBe(false);
    const snap = store.getSnapshot();
    store.close();
    expect(store.getSnapshot()).toBe(snap);
  });

  it('opening freezes motion and holds the engine; closing reverses both', () => {
    const { store, sink } = setup();
    store.latch();
    expect(motionFreeze.reasons()).toContain('why-overlay');
    expect(sink.setExpanded).toHaveBeenLastCalledWith(true);
    store.close();
    expect(motionFreeze.reasons()).not.toContain('why-overlay');
    expect(sink.setExpanded).toHaveBeenLastCalledWith(false);
  });

  it('does not release the engine hold while an outside hold (the spread) is on', () => {
    const { store, sink } = setup(true);
    store.latch();
    store.close();
    expect(sink.setExpanded).toHaveBeenLastCalledWith(true);
  });

  it('next/prev move the focused row and wrap; setRows sets the count', () => {
    const { store } = setup();
    store.setRows(whyRowsFor([row('a', 0.9), row('b', 0.5), row('c', 0.2)]));
    expect(store.getSnapshot().state.count).toBe(3);
    store.latch();
    store.next();
    expect(store.getSnapshot().state.focusedIndex).toBe(1);
    store.prev();
    store.prev();
    expect(store.getSnapshot().state.focusedIndex).toBe(2);
    store.setCount(1);
    expect(store.getSnapshot().state.focusedIndex).toBe(0);
  });

  it('notifies subscribers on change only, and stops after unsubscribe', () => {
    const { store } = setup();
    const fn = vi.fn();
    const off = store.subscribe(fn);
    store.release();
    expect(fn).not.toHaveBeenCalled();
    store.hold();
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    store.release();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('privacy marks the overlay redacted without closing it', () => {
    const { store } = setup();
    store.latch();
    store.setPrivacy(true);
    expect(store.getSnapshot().state).toMatchObject({ open: true, redacted: true });
    store.setPrivacy(false);
    expect(store.getSnapshot().state.redacted).toBe(false);
  });
});

describe('createExpandHold', () => {
  it('re-asserts the hold on a newly bound engine and after an outside release', () => {
    const hold = createExpandHold(() => false);
    hold.set('overlay', true);
    const sink = { setExpanded: vi.fn<(v: boolean) => void>() };
    hold.bind(sink);
    expect(sink.setExpanded).toHaveBeenLastCalledWith(true);
    sink.setExpanded.mockClear();
    hold.reassert();
    expect(sink.setExpanded).toHaveBeenLastCalledWith(true);
    hold.set('overlay', false);
    expect(sink.setExpanded).toHaveBeenLastCalledWith(false);
    sink.setExpanded.mockClear();
    hold.reassert();
    expect(sink.setExpanded).not.toHaveBeenCalled();
  });

  it('keeps the hold while either the overlay or the popover holds it', () => {
    const hold = createExpandHold(() => false);
    const sink = { setExpanded: vi.fn<(v: boolean) => void>() };
    hold.bind(sink);
    hold.set('overlay', true);
    hold.set('popover', true);
    hold.set('overlay', false);
    expect(sink.setExpanded).toHaveBeenLastCalledWith(true);
    hold.set('popover', false);
    expect(sink.setExpanded).toHaveBeenLastCalledWith(false);
  });

  it('unbinding releases the old engine; calls without an engine are safe', () => {
    const hold = createExpandHold(() => false);
    hold.set('popover', true);
    const sink = { setExpanded: vi.fn<(v: boolean) => void>() };
    hold.bind(sink);
    hold.bind(null);
    expect(sink.setExpanded).toHaveBeenLastCalledWith(false);
    expect(() => hold.set('popover', false)).not.toThrow();
  });
});

describe('whyPopoverStore', () => {
  it('opens for one Watch, freezes motion and holds the engine; close reverses', () => {
    const hold = createExpandHold(() => false);
    const sink = { setExpanded: vi.fn<(v: boolean) => void>() };
    hold.bind(sink);
    const popover = createWhyPopoverStore({ hold });
    popover.open('world');
    expect(popover.getSnapshot()).toBe('world');
    expect(motionFreeze.reasons()).toContain('why-popover');
    expect(sink.setExpanded).toHaveBeenLastCalledWith(true);
    popover.open('local');
    expect(popover.getSnapshot()).toBe('local');
    popover.close();
    expect(popover.getSnapshot()).toBeNull();
    expect(motionFreeze.reasons()).not.toContain('why-popover');
    expect(sink.setExpanded).toHaveBeenLastCalledWith(false);
  });
});

describe('whyRowsFor (rows in salience order)', () => {
  it('ranks rows 1..n in input order with the score and the dominant term', () => {
    const rows = whyRowsFor([
      row('world', 0.734, decomposition({ D: 0.4, N: 0.1, Q: -0.05 })),
      row('local', 0.41, decomposition({ H: 0.05, N: 0.2 })),
      row('live', 0.2, undefined),
    ]);
    expect(rows.map((r) => [r.id, r.rank])).toEqual([
      ['world', 1],
      ['local', 2],
      ['live', 3],
    ]);
    expect(rows[0]).toMatchObject({ score: 0.734, reason: 'mostly Surprise', dominant: 'D' });
    expect(rows[1]).toMatchObject({ reason: 'mostly New', dominant: 'N' });
    expect(rows[2]).toMatchObject({ reason: 'simple order', dominant: null });
  });

  it('names an override instead of a term (the override owns the placement)', () => {
    const [pinned, muted, snoozed] = whyRowsFor([
      row('a', 1, decomposition({ D: 0.4 }, 'pin')),
      row('b', 0, decomposition({ D: 0.4 }, 'mute')),
      row('c', 0, decomposition({ D: 0.4 }, 'snooze')),
    ]);
    expect(pinned?.reason).toBe('pinned by you');
    expect(muted?.reason).toBe('muted by you');
    expect(snoozed?.reason).toBe('snoozed by you');
  });

  it('never claims Surprise for a sample (R3 honesty)', () => {
    const [sample] = whyRowsFor([row('live', 0.6, decomposition({ D: 0.5, F: 0.1 }))], {
      isSample: (id) => id === 'live',
    });
    expect(sample).toMatchObject({ reason: 'sample: placed by its template', dominant: null });
  });

  it('formats a row as "rank. name — score 0.73 — reason"', () => {
    const [r] = whyRowsFor([row('world', 0.734, decomposition({ D: 0.4 }), 'World news')]);
    expect(r && whyRowText(r)).toBe('1. World news — score 0.73 — mostly Surprise');
  });
});

describe('dominantTermOf', () => {
  it('picks the largest |contribution|, ties broken by the summation order', () => {
    expect(dominantTermOf(decomposition({ Q: -0.6, D: 0.3 }))).toBe('Q');
    expect(dominantTermOf(decomposition({ N: 0.3, H: 0.3 }))).toBe('H');
  });

  it("breaks every tie in core's SALIENCE_TERM_ORDER", () => {
    SALIENCE_TERM_ORDER.forEach((a, i) => {
      for (const b of SALIENCE_TERM_ORDER.slice(i + 1)) {
        expect(dominantTermOf(decomposition({ [b]: 0.2, [a]: -0.2 }))).toBe(a);
      }
    });
  });

  it('is null below the noise floor or with no decomposition', () => {
    expect(dominantTermOf(decomposition({ D: 0.01 }))).toBeNull();
    expect(dominantTermOf(undefined)).toBeNull();
  });
});
