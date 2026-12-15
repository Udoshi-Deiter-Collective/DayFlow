import {
  type Color,
  converter,
  differenceEuclidean,
  filterDeficiencyDeuter,
  filterDeficiencyProt,
  filterDeficiencyTrit,
  wcagContrast,
} from 'culori';

import type { Hex } from '../types.js';

/**
 * Thin, typed wrappers over culori so the rest of the codebase has one source of color truth.
 * The validator is build-time only: culori is a devDependency of @widgethub/tokens and must never
 * become a runtime dependency (see packages/tokens/package.json).
 *
 * Verified against culori@4.0.2 on the shipped Lumen palette (docs/DESIGN_SYSTEM.md), reproducing
 * the numbers recorded in 01-04-PLAN.md <measured_palette>:
 *   oklabOf(slot-1 blue)                    -> L 57.53, C 16.26 (x100)
 *   deltaE(slot-1 blue, slot-2 orange)      -> 33.59
 *   contrast(ink.primary, surface.chart)    -> 19.17
 *   deltaE(simulate trit slot-4, slot-5)    -> 7.50 (the known failing pair)
 * (Raw hex literals are deliberately absent here: scan-raw-colors.mjs scans this file.)
 */

/** The three dichromacies the gate evaluates, plus the identity `normal`. */
export type Cvd = 'normal' | 'prot' | 'deuter' | 'trit';

export interface Oklab {
  /** Lightness on the 0-100 scale DESIGN_SYSTEM.md uses. */
  readonly l: number;
  /** Chroma = sqrt(a^2 + b^2), on the same x100 scale. */
  readonly c: number;
}

/**
 * A color flowing through the validator: either a hex literal from a Theme, or a culori Color
 * object produced by a CVD simulation. deltaE and contrast accept both.
 *
 * CRITICAL: simulate() returns the Color object, NOT a serialized hex string. Serializing a
 * simulated color to a sRGB hex first clamps it into the sRGB gamut, which destroys about three
 * units of OKLab separation on out-of-gamut dichromat results. Measured: the slot-4/slot-5
 * tritanopia pair separates by 7.50 as objects but only 4.42 after a hex round-trip. The 7.50 value
 * is the one recorded throughout 01-04-PLAN.md (<measured_palette>, the Task 3 checkpoint table, and
 * palette-exemptions.json measuredAtGrant), so the object form is the correct, calibrated path.
 */
export type ColorInput = Hex | Color;

const toOklab = converter('oklab');

/** culori's CVD filters are typed `<C extends Color>(c: C) => C` - they require a Color, not a
 *  string. We parse every input to a Color first, so the filters stay type-clean. */
const toRgb = converter('rgb');

/** `differenceEuclidean('oklab')` returns a 0-1 distance; the gate works in the x100 unit. */
const euclideanOklab = differenceEuclidean('oklab');

/**
 * Memoise the three filter instances at module scope. Constructing them per call is the main cost
 * of the heaviest rule (cvd-all-pairs-separation: 28 pairs x 3 simulations). Severity 1.0 is full
 * dichromacy - the conservative choice.
 */
const CVD_FILTERS: Readonly<Record<Exclude<Cvd, 'normal'>, <C extends Color>(color: C) => C>> = {
  prot: filterDeficiencyProt(1),
  deuter: filterDeficiencyDeuter(1),
  trit: filterDeficiencyTrit(1),
};

/** Parse any ColorInput into a concrete Color object, throwing on an unparseable value. */
const parseColor = (color: ColorInput): Color => {
  const c = toRgb(color);
  if (c === undefined) {
    throw new Error(`color: culori could not parse color ${JSON.stringify(color)}`);
  }
  return c;
};

/** OKLab lightness and chroma of a color, both on the x100 scale DESIGN_SYSTEM.md uses. */
export const oklabOf = (color: ColorInput): Oklab => {
  const o = toOklab(color);
  if (o === undefined) {
    throw new Error(`oklabOf: culori could not parse color ${JSON.stringify(color)}`);
  }
  return { l: o.l * 100, c: Math.sqrt(o.a * o.a + o.b * o.b) * 100 };
};

/** OKLab Euclidean distance between two colors, on the x100 scale (DESIGN_SYSTEM.md "OKLab x100"). */
export const deltaE = (a: ColorInput, b: ColorInput): number => euclideanOklab(a, b) * 100;

/**
 * Simulate a color under a color-vision deficiency. `normal` is the identity. The others apply the
 * memoised full-dichromacy filter and return the culori Color OBJECT (see ColorInput's warning:
 * never serialize to hex before measuring, or gamut clamping erases real separation).
 */
export const simulate = (cvd: Cvd, color: ColorInput): Color => {
  const parsed = parseColor(color);
  if (cvd === 'normal') {
    return parsed;
  }
  return CVD_FILTERS[cvd](parsed);
};

/** WCAG 2.2 relative-contrast ratio between two colors (1.0 to 21.0). */
export const contrast = (a: ColorInput, b: ColorInput): number => wcagContrast(a, b);
