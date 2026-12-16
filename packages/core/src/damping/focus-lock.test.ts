import { describe, expect, it } from 'vitest';
import { isFocusLocked } from './focus-lock.js';

/** The fully-unlocked baseline: no attention indicators active, scroll/foreground long past. */
const UNLOCKED = {
  pointerWithin: false,
  focusWithin: false,
  scrollAgeMs: 10_000,
  foregroundAgeMs: 10_000,
  widgetExpanded: false,
  inputFocused: false,
} as const;

describe('isFocusLocked — no reflow while attention is on the board (ENG-04)', () => {
  it('all indicators clear → unlocked', () => {
    expect(isFocusLocked(UNLOCKED)).toBe(false);
  });

  it('pointer within the board → locked', () => {
    expect(isFocusLocked({ ...UNLOCKED, pointerWithin: true })).toBe(true);
  });

  it('focus within the board → locked', () => {
    expect(isFocusLocked({ ...UNLOCKED, focusWithin: true })).toBe(true);
  });

  it('a widget expanded → locked', () => {
    expect(isFocusLocked({ ...UNLOCKED, widgetExpanded: true })).toBe(true);
  });

  it('a text input focused → locked', () => {
    expect(isFocusLocked({ ...UNLOCKED, inputFocused: true })).toBe(true);
  });

  it('scroll age threshold is exactly 400 ms (399 locked, 400 unlocked)', () => {
    expect(isFocusLocked({ ...UNLOCKED, scrollAgeMs: 399 })).toBe(true);
    expect(isFocusLocked({ ...UNLOCKED, scrollAgeMs: 400 })).toBe(false);
  });

  it('foreground age threshold is exactly 1500 ms (1499 locked, 1500 unlocked)', () => {
    expect(isFocusLocked({ ...UNLOCKED, foregroundAgeMs: 1499 })).toBe(true);
    expect(isFocusLocked({ ...UNLOCKED, foregroundAgeMs: 1500 })).toBe(false);
  });
});
