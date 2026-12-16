import { describe, expect, it } from 'vitest';
import { V1_GLOBAL_WEIGHTS } from '../salience/types.js';
import { BUILT_IN_PRESETS, type SalienceWeightOffsets, type TuningPresetId } from './types.js';

const OFFSET_KEYS: readonly (keyof SalienceWeightOffsets)[] = [
  'wD',
  'wH',
  'wA',
  'wV',
  'wF',
  'wN',
  'wQ',
];

describe('BUILT_IN_PRESETS (D-02 / §4.1)', () => {
  const presetIds: readonly Exclude<TuningPresetId, 'custom'>[] = [
    'orient',
    'focus',
    'markets',
    'culture',
    'essential',
  ];

  it('defines exactly the five non-custom presets', () => {
    expect(Object.keys(BUILT_IN_PRESETS).sort()).toEqual([...presetIds].sort());
  });

  it('every preset offset is within the ±0.08 bound on every term', () => {
    for (const id of presetIds) {
      const offsets = BUILT_IN_PRESETS[id];
      for (const key of OFFSET_KEYS) {
        expect(offsets[key]).toBeGreaterThanOrEqual(-0.08);
        expect(offsets[key]).toBeLessThanOrEqual(0.08);
      }
    }
  });

  it('every preset carries all seven term offsets', () => {
    for (const id of presetIds) {
      expect(Object.keys(BUILT_IN_PRESETS[id]).sort()).toEqual([...OFFSET_KEYS].sort());
    }
  });

  it('base v1 weights are the offset anchor and are not mutated by reading a preset', () => {
    const before = { ...V1_GLOBAL_WEIGHTS };
    void BUILT_IN_PRESETS.focus;
    expect(V1_GLOBAL_WEIGHTS).toEqual(before);
  });
});
