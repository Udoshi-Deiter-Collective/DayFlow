import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { clamp01, deviationFromZ } from './components.js';

describe('clamp01', () => {
  it('clamps negative values to 0', () => {
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(-1e9)).toBe(0);
  });

  it('clamps values above 1 to 1', () => {
    expect(clamp01(1.5)).toBe(1);
    expect(clamp01(1e9)).toBe(1);
  });

  it('passes values already in [0,1] through unchanged', () => {
    expect(clamp01(0)).toBe(0);
    expect(clamp01(0.42)).toBe(0.42);
    expect(clamp01(1)).toBe(1);
  });

  it('always returns a value in [0,1] for any finite input (property)', () => {
    fc.assert(
      fc.property(
        fc.float({ min: Math.fround(-1000), max: Math.fround(1000), noNaN: true }),
        (x) => {
          const c = clamp01(x);
          return c >= 0 && c <= 1;
        },
      ),
    );
  });

  it('is idempotent (clamp01(clamp01(x)) === clamp01(x))', () => {
    fc.assert(
      fc.property(fc.float({ min: Math.fround(-10), max: Math.fround(10), noNaN: true }), (x) => {
        return clamp01(clamp01(x)) === clamp01(x);
      }),
    );
  });
});

describe('deviationFromZ (D = min(1, |z| / 3.5))', () => {
  it('is 0 when sigma is 0 (a constant segment is never anomalous)', () => {
    expect(deviationFromZ(0)).toBe(0);
  });

  it('is symmetric in the sign of z (|z|)', () => {
    expect(deviationFromZ(2)).toBe(deviationFromZ(-2));
  });

  it('reaches exactly 1 at |z| = 3.5 and saturates beyond', () => {
    expect(deviationFromZ(3.5)).toBeCloseTo(1, 12);
    expect(deviationFromZ(7)).toBe(1);
    expect(deviationFromZ(-10)).toBe(1);
  });

  it('is |z| / 3.5 in the linear region', () => {
    expect(deviationFromZ(1.75)).toBeCloseTo(0.5, 12);
  });

  it('never emits NaN and always lands in [0,1] for any finite sigma (property)', () => {
    fc.assert(
      fc.property(fc.float({ min: Math.fround(-100), max: Math.fround(100), noNaN: true }), (z) => {
        const d = deviationFromZ(z);
        return !Number.isNaN(d) && d >= 0 && d <= 1;
      }),
    );
  });
});
