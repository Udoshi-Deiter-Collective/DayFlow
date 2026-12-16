/**
 * cvd-filter.test.ts — proves the capture-time feColorMatrix (D-11) is the SAME dichromat model
 * culori gives the numeric palette gate, not a hand-typed matrix that could drift from it.
 *
 * The decisive test applies the recovered feColorMatrix to a concrete color BY HAND (the SVG matrix
 * arithmetic) and asserts the result equals culori's own `filterDeficiency*(1)` output for that
 * color, in gamma sRGB, to tight tolerance. If someone re-typed the matrix from a paper and it
 * drifted from culori even slightly, this test fails.
 */

import {
  type Color,
  filterDeficiencyDeuter,
  filterDeficiencyProt,
  filterDeficiencyTrit,
} from 'culori';
import { describe, expect, it } from 'vitest';
import { CVD_TYPES, type CvdType, cvdFilterMatrix } from './cvd-filter.js';

/** Parse an feColorMatrix `values` string into its 20 numbers. */
function parseMatrix(values: string): number[] {
  const nums = values.trim().split(/\s+/).map(Number);
  return nums;
}

/** The three culori filters keyed by our public CVD-type names. */
const CULORI: Record<CvdType, <C extends Color>(c: C) => C> = {
  protanopia: filterDeficiencyProt(1),
  deuteranopia: filterDeficiencyDeuter(1),
  tritanopia: filterDeficiencyTrit(1),
};

/** Apply a parsed 20-value feColorMatrix to an sRGB color (the SVG matrix arithmetic). */
function applyMatrix(
  values: number[],
  rgb: { r: number; g: number; b: number },
): {
  r: number;
  g: number;
  b: number;
} {
  const [r, g, b] = [rgb.r, rgb.g, rgb.b];
  return {
    r: (values[0] ?? 0) * r + (values[1] ?? 0) * g + (values[2] ?? 0) * b + (values[4] ?? 0),
    g: (values[5] ?? 0) * r + (values[6] ?? 0) * g + (values[7] ?? 0) * b + (values[9] ?? 0),
    b: (values[10] ?? 0) * r + (values[11] ?? 0) * g + (values[12] ?? 0) * b + (values[14] ?? 0),
  };
}

describe('CVD_TYPES', () => {
  it('names the three dichromacies the capture filter simulates', () => {
    expect(CVD_TYPES).toEqual(['protanopia', 'deuteranopia', 'tritanopia']);
  });
});

describe('cvdFilterMatrix', () => {
  for (const type of CVD_TYPES) {
    it(`returns a 20-number feColorMatrix value string for ${type}`, () => {
      const nums = parseMatrix(cvdFilterMatrix(type));
      expect(nums).toHaveLength(20);
      for (const n of nums) {
        expect(Number.isFinite(n)).toBe(true);
      }
    });

    it(`keeps the alpha row the identity and all offsets zero for ${type}`, () => {
      const v = parseMatrix(cvdFilterMatrix(type));
      // RGB offsets (indices 4, 9, 14) are zero — the map is offset-free (black -> black).
      expect(v[4]).toBe(0);
      expect(v[9]).toBe(0);
      expect(v[14]).toBe(0);
      // Alpha row is identity: 0 0 0 1 0 — a CVD simulation never touches opacity.
      expect(v.slice(15)).toEqual([0, 0, 0, 1, 0]);
    });

    it(`reproduces culori's own ${type} simulation on a mid-tone within tolerance`, () => {
      // A color with distinct channels so a wrong matrix cannot coincidentally match.
      const sample = { mode: 'rgb', r: 0.72, g: 0.31, b: 0.58 } as const;
      const viaMatrix = applyMatrix(parseMatrix(cvdFilterMatrix(type)), sample);
      const viaCulori = CULORI[type](sample);
      expect(viaMatrix.r).toBeCloseTo(viaCulori.r ?? 0, 6);
      expect(viaMatrix.g).toBeCloseTo(viaCulori.g ?? 0, 6);
      expect(viaMatrix.b).toBeCloseTo(viaCulori.b ?? 0, 6);
    });
  }

  it('is not the identity — it actually shifts a known color (protanopia reds collapse)', () => {
    // Pure red under protanopia loses most of its red channel (the classic prot signature):
    // the recovered matrix must materially change (1,0,0), proving it is a real simulation.
    const v = parseMatrix(cvdFilterMatrix('protanopia'));
    const red = applyMatrix(v, { r: 1, g: 0, b: 0 });
    const viaCulori = filterDeficiencyProt(1)({ mode: 'rgb', r: 1, g: 0, b: 0 });
    // Not the identity: red.r is driven far below 1.
    expect(red.r).toBeLessThan(0.5);
    // And it matches culori's red exactly.
    expect(red.r).toBeCloseTo(viaCulori.r ?? 0, 6);
  });
});
