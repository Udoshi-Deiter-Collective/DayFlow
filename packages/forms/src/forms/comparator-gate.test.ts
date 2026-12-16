import { describe, expect, it } from 'vitest';
import type { ComparatorSpec, QuantitativeInput, StatTileInput, StatusListInput } from './types.js';

describe('comparator requirement (FORM-02 / D-12)', () => {
  it('typechecks a quantitative input WITH a comparator', () => {
    const input: StatTileInput = {
      comparator: { kind: 'target', value: 10000, label: 'Daily goal' },
      label: 'Steps',
      value: 8420,
    };
    expect(input.comparator.kind).toBe('target');
  });

  it('fails to typecheck a quantitative input WITHOUT a comparator', () => {
    // @ts-expect-error FORM-02: QuantitativeInput.comparator is REQUIRED. If the field ever becomes
    // optional this @ts-expect-error goes unused and the test file fails to compile — the type-level
    // proof that omission is impossible.
    const missing: QuantitativeInput = { label: 'Steps' };
    // Reference `missing` so noUnusedVariables stays quiet; the proof is the @ts-expect-error above.
    expect(missing).toBeDefined();
  });

  it('cannot set comparator to undefined (exactOptionalPropertyTypes)', () => {
    // @ts-expect-error `comparator: undefined` defeats FORM-02 and does not typecheck under
    // exactOptionalPropertyTypes — it is neither a valid ComparatorSpec nor an absent optional.
    const bad: QuantitativeInput = { comparator: undefined, label: 'Steps' };
    expect(bad).toBeDefined();
  });

  it('allows a non-quantitative form (status list) to carry NO comparator', () => {
    const statusList: StatusListInput = {
      rows: [{ status: 'warning', label: 'Battery', value: '18%', action: 'Charge' }],
    };
    expect(statusList.rows).toHaveLength(1);
  });
});

describe('ComparatorSpec kinds (all four variants construct)', () => {
  it('target carries a value and a label', () => {
    const c: ComparatorSpec = { kind: 'target', value: 10000, label: 'Daily goal' };
    expect(c).toStrictEqual({ kind: 'target', value: 10000, label: 'Daily goal' });
  });

  it('baseline carries an envelope and a label', () => {
    const c: ComparatorSpec = { kind: 'baseline', envelope: [6200, 9800], label: 'Your usual' };
    expect(c.kind === 'baseline' && c.envelope).toStrictEqual([6200, 9800]);
  });

  it('priorPeriod carries a value and a named period', () => {
    const c: ComparatorSpec = { kind: 'priorPeriod', value: 7800, period: 'last week' };
    expect(c.kind === 'priorPeriod' && c.period).toBe('last week');
  });

  it('normative carries a band and a label', () => {
    const c: ComparatorSpec = { kind: 'normative', band: [7000, 10000], label: 'Recommended' };
    expect(c.kind === 'normative' && c.band).toStrictEqual([7000, 10000]);
  });
});
