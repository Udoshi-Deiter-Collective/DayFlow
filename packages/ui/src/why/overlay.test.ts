import { describe, expect, it } from 'vitest';
import { INITIAL_WHY_OVERLAY, type WhyOverlayState, whyOverlayReducer } from './overlay.js';

const open = (count: number, focusedIndex = 0): WhyOverlayState => ({
  open: true,
  focusedIndex,
  count,
  redacted: false,
});

describe('whyOverlayReducer', () => {
  it('starts closed', () => {
    expect(INITIAL_WHY_OVERLAY).toEqual({
      open: false,
      focusedIndex: 0,
      count: 0,
      redacted: false,
    });
  });

  it('toggle opens a closed overlay at index 0', () => {
    const s = whyOverlayReducer(
      { ...INITIAL_WHY_OVERLAY, count: 4, focusedIndex: 2 },
      {
        type: 'toggle',
      },
    );
    expect(s.open).toBe(true);
    expect(s.focusedIndex).toBe(0);
  });

  it('toggle and escape close an open overlay', () => {
    expect(whyOverlayReducer(open(3, 1), { type: 'toggle' }).open).toBe(false);
    expect(whyOverlayReducer(open(3, 1), { type: 'escape' }).open).toBe(false);
  });

  it('escape on a closed overlay is a no-op', () => {
    expect(whyOverlayReducer(INITIAL_WHY_OVERLAY, { type: 'escape' })).toEqual(INITIAL_WHY_OVERLAY);
  });

  it('next wraps from last to 0; prev wraps from 0 to last', () => {
    expect(whyOverlayReducer(open(3, 2), { type: 'next' }).focusedIndex).toBe(0);
    expect(whyOverlayReducer(open(3, 0), { type: 'next' }).focusedIndex).toBe(1);
    expect(whyOverlayReducer(open(3, 0), { type: 'prev' }).focusedIndex).toBe(2);
    expect(whyOverlayReducer(open(3, 2), { type: 'prev' }).focusedIndex).toBe(1);
  });

  it('next/prev do nothing while closed or with no items', () => {
    const closed = { ...INITIAL_WHY_OVERLAY, count: 3, focusedIndex: 1 };
    expect(whyOverlayReducer(closed, { type: 'next' })).toEqual(closed);
    expect(whyOverlayReducer(open(0), { type: 'prev' }).focusedIndex).toBe(0);
  });

  it('set-count clamps focusedIndex', () => {
    const s = whyOverlayReducer(open(5, 4), { type: 'set-count', count: 2 });
    expect(s.count).toBe(2);
    expect(s.focusedIndex).toBe(1);
    const empty = whyOverlayReducer(open(5, 4), { type: 'set-count', count: 0 });
    expect(empty.focusedIndex).toBe(0);
    const bad = whyOverlayReducer(open(5, 4), { type: 'set-count', count: Number.NaN });
    expect(bad.count).toBe(0);
    expect(whyOverlayReducer(open(5, 4), { type: 'set-count', count: -3 }).count).toBe(0);
  });

  it('privacy-on keeps the overlay open but redacts; privacy-off clears it', () => {
    const on = whyOverlayReducer(open(3, 1), { type: 'privacy-on' });
    expect(on).toEqual({ open: true, focusedIndex: 1, count: 3, redacted: true });
    expect(whyOverlayReducer(on, { type: 'privacy-off' }).redacted).toBe(false);
  });

  it('never mutates its input', () => {
    const s = Object.freeze(open(3, 1));
    for (const e of [
      { type: 'toggle' },
      { type: 'escape' },
      { type: 'next' },
      { type: 'prev' },
      { type: 'set-count', count: 1 },
      { type: 'privacy-on' },
      { type: 'privacy-off' },
    ] as const) {
      expect(() => whyOverlayReducer(s, e)).not.toThrow();
    }
    expect(s).toEqual(open(3, 1));
  });
});
