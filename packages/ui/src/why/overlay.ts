/**
 * The ?/W Why overlay state machine (BOARD-04 / D-15). One pure reducer shared by the grid and the
 * orbit stage so both surfaces open, cycle and redact identically.
 *
 * Never mutates: every change returns a fresh object; a no-op event returns the input reference
 * unchanged so React can bail out of a re-render.
 */

export interface WhyOverlayState {
  readonly open: boolean;
  readonly focusedIndex: number;
  readonly count: number;
  readonly redacted: boolean;
}

export type WhyOverlayEvent =
  | { readonly type: 'toggle' }
  | { readonly type: 'escape' }
  | { readonly type: 'next' }
  | { readonly type: 'prev' }
  | { readonly type: 'set-count'; readonly count: number }
  | { readonly type: 'privacy-on' }
  | { readonly type: 'privacy-off' };

export const INITIAL_WHY_OVERLAY: WhyOverlayState = {
  open: false,
  focusedIndex: 0,
  count: 0,
  redacted: false,
};

const sanitizeCount = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

const clampIndex = (i: number, count: number): number =>
  count === 0 ? 0 : Math.min(Math.max(i, 0), count - 1);

const step = (s: WhyOverlayState, delta: 1 | -1): WhyOverlayState => {
  if (!s.open || s.count === 0) {
    return s;
  }
  return { ...s, focusedIndex: (s.focusedIndex + delta + s.count) % s.count };
};

export const whyOverlayReducer = (s: WhyOverlayState, e: WhyOverlayEvent): WhyOverlayState => {
  switch (e.type) {
    case 'toggle':
      return s.open ? { ...s, open: false } : { ...s, open: true, focusedIndex: 0 };
    case 'escape':
      return s.open ? { ...s, open: false } : s;
    case 'next':
      return step(s, 1);
    case 'prev':
      return step(s, -1);
    case 'set-count': {
      const count = sanitizeCount(e.count);
      return { ...s, count, focusedIndex: clampIndex(s.focusedIndex, count) };
    }
    case 'privacy-on':
      return s.redacted ? s : { ...s, redacted: true };
    case 'privacy-off':
      return s.redacted ? { ...s, redacted: false } : s;
    default: {
      const unreachable: never = e;
      return unreachable;
    }
  }
};
