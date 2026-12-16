import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  compileBreakingEvergreen,
  compileQuietComplete,
  compileSurprisesDeadlines,
} from './sliders.js';

const closeTo = (actual: number, expected: number): boolean => Math.abs(actual - expected) < 1e-9;

describe('compileSurprisesDeadlines (D-06: ΔwD = -0.06·s, ΔwH = +0.06·s)', () => {
  it('s = -1 favours anomalies: ΔwD = +0.06, ΔwH = -0.06', () => {
    const r = compileSurprisesDeadlines(-1);
    expect(closeTo(r.wD, 0.06)).toBe(true);
    expect(closeTo(r.wH, -0.06)).toBe(true);
  });

  it('s = +1 favours deadlines: ΔwD = -0.06, ΔwH = +0.06', () => {
    const r = compileSurprisesDeadlines(1);
    expect(closeTo(r.wD, -0.06)).toBe(true);
    expect(closeTo(r.wH, 0.06)).toBe(true);
  });

  it('s = 0 is neutral: no change on either term', () => {
    const r = compileSurprisesDeadlines(0);
    expect(r.wD).toBe(0);
    expect(r.wH).toBe(0);
  });

  it('property: both outputs stay clamped within ±0.08 for any slider value', () => {
    fc.assert(
      fc.property(fc.float({ min: -10, max: 10, noNaN: true }), (s) => {
        const r = compileSurprisesDeadlines(s);
        return r.wD >= -0.08 && r.wD <= 0.08 && r.wH >= -0.08 && r.wH <= 0.08;
      }),
    );
  });
});

describe('compileBreakingEvergreen (D-06: ΔwN = +0.04·(72-h)/48, h∈[24,168])', () => {
  it('h = 24 (breaking) gives ΔwN = +0.04 and half-life 24', () => {
    const r = compileBreakingEvergreen(24);
    expect(r.halfLifeHours).toBe(24);
    expect(closeTo(r.wN, 0.04)).toBe(true);
  });

  it('h = 168 (evergreen) clamps ΔwN to -0.04 and half-life 168', () => {
    const r = compileBreakingEvergreen(168);
    expect(r.halfLifeHours).toBe(168);
    expect(closeTo(r.wN, -0.04)).toBe(true);
  });

  it('h = 72 (default) gives ΔwN = 0', () => {
    const r = compileBreakingEvergreen(72);
    expect(r.halfLifeHours).toBe(72);
    expect(r.wN).toBe(0);
  });

  it('property: ΔwN is always within the ±0.04 bound', () => {
    fc.assert(
      fc.property(fc.float({ min: 1, max: 1000, noNaN: true }), (h) => {
        const r = compileBreakingEvergreen(h);
        return r.wN >= -0.04 && r.wN <= 0.04;
      }),
    );
  });
});

describe('compileQuietComplete (D-06: ΔwQ = -0.06·q, floor = 0.16 - 0.04·q)', () => {
  it('q = +1 (quiet) recedes faster: ΔwQ = -0.06, floor = 0.12', () => {
    const r = compileQuietComplete(1);
    expect(closeTo(r.wQ, -0.06)).toBe(true);
    expect(closeTo(r.displayFloor, 0.12)).toBe(true);
  });

  it('q = -1 (complete): ΔwQ = +0.06, floor = 0.20', () => {
    const r = compileQuietComplete(-1);
    expect(closeTo(r.wQ, 0.06)).toBe(true);
    expect(closeTo(r.displayFloor, 0.2)).toBe(true);
  });

  it('q = 0 is neutral: ΔwQ = 0, floor = 0.16', () => {
    const r = compileQuietComplete(0);
    expect(r.wQ).toBe(0);
    expect(closeTo(r.displayFloor, 0.16)).toBe(true);
  });

  it('property: ΔwQ clamped ±0.08 and floor always within [0.12, 0.22]', () => {
    fc.assert(
      fc.property(fc.float({ min: -10, max: 10, noNaN: true }), (q) => {
        const r = compileQuietComplete(q);
        return (
          r.wQ >= -0.08 &&
          r.wQ <= 0.08 &&
          r.displayFloor >= 0.12 &&
          r.displayFloor <= 0.22
        );
      }),
    );
  });
});
