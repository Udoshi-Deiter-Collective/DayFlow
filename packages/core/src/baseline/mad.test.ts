import { describe, expect, it } from 'vitest';
import { mad, median, quantile, robustZ } from './mad.js';

describe('median', () => {
  it('returns the middle of an odd-length set', () => {
    expect(median([3, 1, 2])).toBe(2);
  });

  it('averages the two middle values of an even-length set', () => {
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it('does not mutate its input (immutable copy before sort)', () => {
    const input = [3, 1, 2];
    median(input);
    expect(input).toEqual([3, 1, 2]);
  });

  it('handles a single element', () => {
    expect(median([42])).toBe(42);
  });

  it('returns 0 for an empty set (defined, not NaN)', () => {
    expect(median([])).toBe(0);
  });
});

describe('mad (median absolute deviation)', () => {
  it('is the median of absolute deviations from the median', () => {
    // xs = [1,2,3,4,5], med = 3; abs devs = [2,1,0,1,2]; median = 1
    expect(mad([1, 2, 3, 4, 5], 3)).toBe(1);
  });

  it('is 0 for a constant set', () => {
    expect(mad([7, 7, 7], 7)).toBe(0);
  });

  it('is 0 for an empty set (median of no deviations)', () => {
    expect(mad([], 0)).toBe(0);
  });

  it('handles a single element', () => {
    // one point, deviation from its own median is 0
    expect(mad([5], 5)).toBe(0);
  });
});

describe('robustZ', () => {
  it('computes (x - med) / (1.4826 * mad)', () => {
    const z = robustZ(10, 4, 2);
    expect(z).toBeCloseTo((10 - 4) / (1.4826 * 2), 10);
  });

  it('returns 0 when mad === 0 (constant-segment guard, never divides by zero)', () => {
    expect(robustZ(10, 4, 0)).toBe(0);
  });

  it('scales by the 1.4826 consistency constant', () => {
    // At x - med = 1.4826 * mad, z should be exactly 1.
    expect(robustZ(4 + 1.4826 * 2, 4, 2)).toBeCloseTo(1, 10);
  });
});

describe('quantile (for p25 / p75)', () => {
  it('p25 and p75 of 1..9 are 3 and 7 (linear interpolation)', () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    expect(quantile(xs, 0.25)).toBeCloseTo(3, 10);
    expect(quantile(xs, 0.75)).toBeCloseTo(7, 10);
  });

  it('does not mutate its input', () => {
    const input = [9, 1, 5];
    quantile(input, 0.5);
    expect(input).toEqual([9, 1, 5]);
  });

  it('returns 0 for an empty set', () => {
    expect(quantile([], 0.5)).toBe(0);
  });

  it('p0 and p1 are the min and max', () => {
    const xs = [4, 1, 9, 2];
    expect(quantile(xs, 0)).toBe(1);
    expect(quantile(xs, 1)).toBe(9);
  });

  it('a single-element set returns that element at every p (length-1 branch)', () => {
    expect(quantile([42], 0)).toBe(42);
    expect(quantile([42], 0.5)).toBe(42);
    expect(quantile([42], 1)).toBe(42);
  });
});
