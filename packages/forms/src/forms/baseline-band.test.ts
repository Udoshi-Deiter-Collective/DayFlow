/**
 * Baseline-band invariants (DESIGN_SYSTEM.md §"The nine forms" row 5) — the product's visual
 * signature. A data line vs. a shaded personal-baseline envelope (~10% wash); when the baseline is
 * provisional the envelope is DOTTED and a "provisional" label is present (FORM-05).
 */

import { describe, expect, it } from 'vitest';
import type { DisplayState } from '../staleness/display-state.js';
import { baselineBand } from './baseline-band.js';
import { MARK } from './builder.js';
import { nodesOfKind, textBlob } from './tree-walk.js';
import type { BaselineBandInput } from './types.js';

const CURRENT: DisplayState = {
  staleness: 'current',
  forecast: false,
  confidence: 1,
  provisional: false,
  error: false,
  ageLabel: null,
};

const input = (over: Partial<BaselineBandInput> = {}): BaselineBandInput => ({
  comparator: { kind: 'baseline', envelope: [80, 120], label: 'your typical' },
  label: 'Resting HR',
  series: [95, 98, 92, 101, 99],
  envelope: [
    { lo: 80, hi: 120 },
    { lo: 82, hi: 118 },
    { lo: 80, hi: 120 },
    { lo: 81, hi: 119 },
    { lo: 80, hi: 120 },
  ],
  ...over,
});

describe('baselineBand', () => {
  it('renders the data line against a shaded (~10% wash) envelope', () => {
    const tree = baselineBand(input(), 'standard', 'lumen-light', CURRENT);
    const paths = nodesOfKind(tree.root, 'path');
    // The envelope wash + the data line = two paths.
    expect(paths.length).toBe(2);
    const wash = paths.find((p) => p.fill !== undefined);
    expect(wash?.opacity).toBe(MARK.washOpacity); // a wash, never a saturated block
  });

  // FORM-05: provisional baseline → dotted envelope + "provisional" label.
  it('provisional → the envelope is DOTTED and a "provisional" label is present', () => {
    const provisional: DisplayState = { ...CURRENT, provisional: true };
    const tree = baselineBand(input(), 'standard', 'lumen-light', provisional);
    const wash = nodesOfKind(tree.root, 'path').find((p) => p.fill !== undefined);
    expect(wash?.dashed).toBe(true); // dotted/dashed envelope outline
    expect(textBlob(tree.root)).toContain('provisional');
  });

  it('current (not provisional) → the envelope is NOT dotted and has no provisional label', () => {
    const tree = baselineBand(input(), 'standard', 'lumen-light', CURRENT);
    const wash = nodesOfKind(tree.root, 'path').find((p) => p.fill !== undefined);
    expect(wash?.dashed).toBeFalsy();
    expect(textBlob(tree.root)).not.toContain('provisional');
  });

  it('is pure data — JSON round-trip deep-equals', () => {
    const tree = baselineBand(input(), 'standard', 'lumen-light', CURRENT);
    expect(JSON.parse(JSON.stringify(tree))).toEqual(tree);
  });
});
