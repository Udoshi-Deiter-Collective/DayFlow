import type { AnyFormInput, FormId } from '@dayflow/forms';
import { FORM_IDS } from '@dayflow/forms';
import { describe, expect, it } from 'vitest';
import type { GalleryTwinModel } from '../forms/formRegistry.js';
import { MASK, redactAnyFormInput, redactText, redactTwinModel } from './redact.js';

/**
 * One specimen per form with EVERY optional string field populated, so the leaf walk proves no
 * human-readable string survives. (The gallery fixtures live in apps/web, which packages/ui may not
 * import, so the specimens are restated here.)
 */
const FIXTURES: Readonly<Record<FormId, AnyFormInput>> = {
  'stat-tile': {
    form: 'stat-tile',
    label: 'Checking balance',
    unit: 'USD',
    value: 3248.6,
    delta: 12.4,
    sparkline: [1, 2, 3],
    comparator: { kind: 'priorPeriod', value: 3100, period: 'last week' },
  },
  hero: {
    form: 'hero',
    label: 'Net worth',
    value: 42000,
    comparator: { kind: 'target', value: 50000, label: 'Year-end goal' },
  },
  bullet: {
    form: 'bullet',
    label: 'Steps today',
    actual: 6400,
    max: 12000,
    bands: [
      { upTo: 4000, tone: 'serious' },
      { upTo: 8000, tone: 'warning' },
      { upTo: 12000, tone: 'good' },
    ],
    comparator: { kind: 'target', value: 10000, label: 'Daily goal' },
  },
  'arc-meter': {
    form: 'arc-meter',
    label: 'Disk used',
    unit: '%',
    value: 71,
    min: 0,
    max: 100,
    comparator: { kind: 'normative', band: [0, 80], label: 'Healthy range' },
  },
  sparkline: {
    form: 'sparkline',
    label: 'Resting heart rate',
    series: [61, 63, 60, 59],
    band: [55, 65],
    comparator: { kind: 'baseline', envelope: [58, 64], label: 'Your usual' },
  },
  'baseline-band': {
    form: 'baseline-band',
    label: 'Inbox volume',
    series: [12, 40, 18],
    envelope: [
      { lo: 10, hi: 20 },
      { lo: 10, hi: 22 },
      { lo: 11, hi: 21 },
    ],
    comparator: { kind: 'baseline', envelope: [10, 22], label: 'Typical Tuesday' },
  },
  flow: {
    form: 'flow',
    label: 'Spending this month',
    classes: [
      { name: 'Groceries', amount: 420, slot: 0 },
      { name: 'Pharmacy', amount: 85, slot: 1 },
    ],
    comparator: { kind: 'priorPeriod', value: 480, period: 'November' },
  },
  'heat-grid': {
    form: 'heat-grid',
    label: 'Meetings by hour',
    rows: 2,
    cols: 2,
    cells: [
      { row: 0, col: 0, intensity: 0.2 },
      { row: 1, col: 1, intensity: 0.9 },
    ],
    comparator: { kind: 'normative', band: [0, 0.5], label: 'Sustainable load' },
  },
  'status-list': {
    form: 'status-list',
    rows: [
      { status: 'critical', label: 'Card payment due', value: '$212.00', action: 'Pay now' },
      { status: 'good', label: 'Prescription refilled' },
    ],
  },
  'horizon-strip': {
    form: 'horizon-strip',
    nowMs: 1_781_524_800_000,
    events: [
      { startsAt: 1_781_528_400_000, endsAt: 1_781_532_000_000, label: 'Oncology follow-up' },
      { startsAt: 1_781_535_600_000, endsAt: 1_781_539_200_000, label: 'School pickup' },
    ],
  },
};

/** Keys whose string values are closed enums (structure), not user content. */
const DISCRIMINANT_KEYS = new Set(['form', 'kind', 'status', 'tone']);

interface Leaf {
  readonly path: string;
  readonly key: string;
  readonly value: unknown;
}

const leaves = (v: unknown, path = '$', key = ''): readonly Leaf[] => {
  if (Array.isArray(v)) {
    return v.flatMap((item, i) => leaves(item, `${path}[${i}]`, key));
  }
  if (v !== null && typeof v === 'object') {
    return Object.entries(v).flatMap(([k, child]) => leaves(child, `${path}.${k}`, k));
  }
  return [{ path, key, value: v }];
};

const contentStrings = (v: unknown): readonly string[] =>
  leaves(v)
    .filter((l) => typeof l.value === 'string' && !DISCRIMINANT_KEYS.has(l.key))
    .map((l) => l.value as string);

const deepFreeze = <T>(o: T): T => {
  if (o !== null && typeof o === 'object') {
    for (const child of Object.values(o)) {
      deepFreeze(child);
    }
    Object.freeze(o);
  }
  return o;
};

describe('redactText', () => {
  it('masks any non-empty string and keeps the empty string', () => {
    expect(MASK).toBe('••••');
    expect(redactText('Market pulse +2.1%')).toBe('••••');
    expect(redactText('')).toBe('');
  });
});

describe('redactAnyFormInput', () => {
  it('has a specimen for every one of the ten forms', () => {
    expect(Object.keys(FIXTURES).sort()).toEqual([...FORM_IDS].sort());
  });

  it.each(FORM_IDS.map((id) => [id] as const))('%s: no input string survives', (id) => {
    const input = deepFreeze(FIXTURES[id]);
    const out = redactAnyFormInput(input);
    const inputStrings = new Set(contentStrings(input));
    expect(inputStrings.size).toBeGreaterThan(0);
    for (const s of contentStrings(out)) {
      expect(inputStrings.has(s)).toBe(false);
      expect(s).toBe(MASK);
    }
  });

  it.each(FORM_IDS.map((id) => [id] as const))('%s: geometry survives, shape is kept', (id) => {
    const input = deepFreeze(FIXTURES[id]);
    const out = redactAnyFormInput(input);
    expect(out.masked).toBe(true);
    expect(out.form).toBe(input.form);
    const shape = (v: unknown) => leaves(v).map((l) => `${l.path}:${typeof l.value}`);
    expect(shape(out)).toEqual([...shape(input), '$.masked:boolean']);
    const numbers = (v: unknown) => leaves(v).filter((l) => typeof l.value === 'number');
    expect(numbers(out)).toEqual(numbers(input));
    const enums = (v: unknown) => leaves(v).filter((l) => DISCRIMINANT_KEYS.has(l.key));
    expect(enums(out)).toEqual(enums(input));
  });

  it.each(FORM_IDS.map((id) => [id] as const))('%s: idempotent and non-mutating', (id) => {
    const input = deepFreeze(FIXTURES[id]);
    const before = JSON.stringify(input);
    const once = redactAnyFormInput(input);
    expect(redactAnyFormInput(once)).toEqual(once);
    expect(JSON.stringify(input)).toBe(before);
  });

  it('keeps a null unit null and an absent unit absent', () => {
    const withNull = redactAnyFormInput({ ...FIXTURES.hero, unit: null } as AnyFormInput);
    expect(withNull.form === 'hero' && withNull.unit).toBeNull();
    const absent = redactAnyFormInput(FIXTURES.hero);
    expect('unit' in absent).toBe(false);
  });
});

describe('redactTwinModel', () => {
  const twin: GalleryTwinModel = deepFreeze({
    caption: 'Checking balance',
    columns: ['Measure', 'Value'],
    rows: [
      [{ text: 'Now' }, { text: '$3,248.60', numeric: true }],
      [{ text: 'last week' }, { text: '$3,100.00', numeric: true }],
    ],
    stateNote: 'as of 3h ago',
  });

  it('masks every cell and keeps caption, columns and state note', () => {
    const out = redactTwinModel(twin);
    expect(out.caption).toBe(twin.caption);
    expect(out.columns).toEqual(twin.columns);
    expect(out.stateNote).toBe(twin.stateNote);
    for (const row of out.rows) {
      for (const cell of row) {
        expect(cell.text).toBe(MASK);
      }
    }
    expect(out.rows.map((r) => r.map((c) => c.numeric))).toEqual([
      [undefined, true],
      [undefined, true],
    ]);
    expect('numeric' in (out.rows[0]?.[0] ?? {})).toBe(false);
  });

  it('is idempotent and non-mutating', () => {
    const once = redactTwinModel(twin);
    expect(redactTwinModel(once)).toEqual(once);
    expect(twin.rows[0]?.[1]?.text).toBe('$3,248.60');
  });
});
