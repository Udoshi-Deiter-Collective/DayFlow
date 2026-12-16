import { describe, expect, it } from 'vitest';
import { BREAKPOINTS, colsForWidth, scaleSpan } from './breakpoints.js';

describe('colsForWidth — viewport width → grid column count (ENGINE.md Stage 5)', () => {
  it('maps each breakpoint band to its column count', () => {
    expect(colsForWidth(1920)).toBe(12);
    expect(colsForWidth(1280)).toBe(12); // exactly at the 12-col minWidth
    expect(colsForWidth(1279)).toBe(8);
    expect(colsForWidth(768)).toBe(8); // exactly at the 8-col minWidth
    expect(colsForWidth(767)).toBe(4);
    expect(colsForWidth(480)).toBe(4); // exactly at the 4-col minWidth
    expect(colsForWidth(479)).toBe(2);
    expect(colsForWidth(0)).toBe(2); // narrowest width resolves to 2-col, never 1-col
  });

  it('never returns 1 from a width (1-col is the context-selected OS-widget surface)', () => {
    for (const w of [0, 100, 479, 480, 767, 768, 1279, 1280, 5000]) {
      expect(colsForWidth(w)).not.toBe(1);
    }
  });

  it('a negative width falls back to the narrowest responsive grid (2-col)', () => {
    // No breakpoint minWidthPx is below 0, so the fallback return fires for a negative width.
    expect(colsForWidth(-100)).toBe(2);
  });
});

describe('scaleSpan — proportional 12-col span onto a narrower grid', () => {
  it('a hero 6/12 span scales proportionally onto each narrower grid', () => {
    expect(scaleSpan(6, 12)).toBe(6);
    expect(scaleSpan(6, 8)).toBe(4);
    expect(scaleSpan(6, 4)).toBe(2);
    expect(scaleSpan(6, 2)).toBe(1); // 6/12 of 2 cols = 1 col (proportional)
    expect(scaleSpan(6, 1)).toBe(1); // clamped to the single available column
  });

  it('a full-width 12/12 span fills any grid', () => {
    expect(scaleSpan(12, 12)).toBe(12);
    expect(scaleSpan(12, 8)).toBe(8);
    expect(scaleSpan(12, 2)).toBe(2);
    expect(scaleSpan(12, 1)).toBe(1);
  });

  it('a compact 2/12 span never collapses below one column', () => {
    expect(scaleSpan(2, 12)).toBe(2);
    expect(scaleSpan(2, 2)).toBe(1);
    expect(scaleSpan(2, 1)).toBe(1);
  });

  it('never exceeds the target grid width', () => {
    for (const cols of [12, 8, 4, 2, 1] as const) {
      for (const span12 of [1, 2, 3, 4, 6, 12]) {
        const scaled = scaleSpan(span12, cols);
        expect(scaled).toBeGreaterThanOrEqual(1);
        expect(scaled).toBeLessThanOrEqual(cols);
      }
    }
  });
});

describe('BREAKPOINTS re-export', () => {
  it('re-exports the five canonical breakpoints', () => {
    expect(BREAKPOINTS.map((b) => b.cols)).toEqual([12, 8, 4, 2, 1]);
  });
});
