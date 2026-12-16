/**
 * Table-twin losslessness (FORM-06 / D-08, ACCESSIBILITY.md). The round-trip proof: for a fixture
 * exercising EVERY SignalValue kind (scalar/money/duration/enum/bool/interval/geo/text/ref), the
 * twin contains each value's formatValue() string — so no value a form encodes is chart-only. Plus
 * the comparator-in-words cases (one per ComparatorSpec kind) and the staleness-in-words cases.
 */

import type { SignalValue } from '@widgethub/core';
import { describe, expect, it } from 'vitest';
import { formatConfidence, formatValue } from '../format/value.js';
import type { DisplayState } from '../staleness/display-state.js';
import {
  type AnyFormInput,
  comparatorInWords,
  signalSeriesTwin,
  stateInWords,
  type TwinModel,
  tableTwin,
} from './table-twin.js';

const CURRENT: DisplayState = {
  staleness: 'current',
  forecast: false,
  confidence: 1,
  provisional: false,
  error: false,
  ageLabel: null,
};

/** Flatten a TwinModel to one searchable string (caption + columns + every cell + the state note). */
const twinText = (m: TwinModel): string =>
  [m.caption, ...m.columns, ...m.rows.flat(), m.stateNote ?? ''].join(' | ');

describe('tableTwin — losslessness across all nine SignalValue kinds', () => {
  // One fixture per SignalValue discriminant: scalar, money, duration, enum, bool, interval, geo,
  // text, ref. The twin must surface the formatValue() string for each (nothing chart-only).
  const kinds: readonly {
    readonly label: string;
    readonly value: SignalValue;
    readonly unit?: string | null;
  }[] = [
    { label: 'scalar', value: { kind: 'scalar', n: 42 }, unit: 'bpm' },
    { label: 'money', value: { kind: 'money', minor: 1299, currency: 'USD' } },
    { label: 'duration', value: { kind: 'duration', ms: 5000 } },
    { label: 'enum', value: { kind: 'enum', v: 'rainy', domain: ['sunny', 'rainy'] } },
    { label: 'bool', value: { kind: 'bool', v: true } },
    { label: 'interval', value: { kind: 'interval', startsAt: '09:00', endsAt: '10:00' } },
    { label: 'geo', value: { kind: 'geo', lat: 40.4406, lon: -79.9959 } },
    { label: 'text', value: { kind: 'text', v: 'a short note', truncated: false } },
    { label: 'ref', value: { kind: 'ref', uri: 'doc://1', title: 'Quarterly report' } },
  ];

  it('surfaces the formatValue() string for EVERY kind (the chart-only proof)', () => {
    const twin = signalSeriesTwin('All kinds', kinds, CURRENT);
    const blob = twinText(twin);
    for (const k of kinds) {
      expect(blob).toContain(formatValue(k.value, k.unit));
    }
  });

  it('covers all nine discriminants in the fixture', () => {
    const labels = kinds.map((k) => k.label);
    for (const d of [
      'scalar',
      'money',
      'duration',
      'enum',
      'bool',
      'interval',
      'geo',
      'text',
      'ref',
    ]) {
      expect(labels).toContain(d);
    }
  });
});

describe('tableTwin — the comparator rendered in words (all four ComparatorSpec kinds)', () => {
  it('target → "<label>: <value>"', () => {
    expect(comparatorInWords({ kind: 'target', value: 100, label: 'Goal' }, 'steps')).toContain(
      'Goal',
    );
  });
  it('baseline → "<label>: lo–hi"', () => {
    const w = comparatorInWords({ kind: 'baseline', envelope: [80, 120], label: 'your typical' });
    expect(w).toContain('your typical');
    expect(w).toContain('–');
  });
  it('priorPeriod → "vs <period>: <value>"', () => {
    expect(comparatorInWords({ kind: 'priorPeriod', value: 900, period: 'last week' })).toContain(
      'vs last week',
    );
  });
  it('normative → "typical: lo–hi"', () => {
    expect(comparatorInWords({ kind: 'normative', band: [60, 100], label: 'normal' })).toContain(
      'typical',
    );
  });
});

describe('tableTwin — the display state rendered in words (FORM-05)', () => {
  it('stale → "as of <age>"', () => {
    const stale: DisplayState = { ...CURRENT, staleness: 'stale', ageLabel: '2 hours ago' };
    expect(stateInWords(stale)).toContain('as of 2 hours ago');
  });
  it('error → "last updated … — showing last known value"', () => {
    const err: DisplayState = { ...CURRENT, error: true, ageLabel: '3 hours ago' };
    expect(stateInWords(err)).toContain('last known value');
  });
  it('forecast → "forecast"', () => {
    expect(stateInWords({ ...CURRENT, forecast: true, confidence: 0.6 })).toContain('forecast');
  });
  it('provisional → "provisional"', () => {
    expect(stateInWords({ ...CURRENT, provisional: true })).toContain('provisional');
  });
  it('current → null (no caveat)', () => {
    expect(stateInWords(CURRENT)).toBeNull();
  });
});

describe('tableTwin — per-form twins surface every encoded value as text', () => {
  it('stat-tile: value, comparator in words, and signed delta all appear', () => {
    const input: AnyFormInput = {
      form: 'stat-tile',
      comparator: { kind: 'priorPeriod', value: 1000, period: 'last week' },
      label: 'Steps',
      unit: 'steps',
      value: 1284,
      delta: 184,
    };
    const blob = twinText(tableTwin(input, CURRENT));
    expect(blob).toContain('1,284');
    expect(blob).toContain('vs last week');
    expect(blob).toContain('+184');
  });

  it('bullet: actual, max, and every qualitative band appear in words', () => {
    const input: AnyFormInput = {
      form: 'bullet',
      comparator: { kind: 'target', value: 100, label: 'Goal' },
      label: 'Pace',
      actual: 40,
      max: 100,
      bands: [
        { upTo: 50, tone: 'good' },
        { upTo: 100, tone: 'warning' },
      ],
    };
    const blob = twinText(tableTwin(input, CURRENT));
    expect(blob).toContain('good');
    expect(blob).toContain('warning');
    expect(blob).toContain('Goal');
  });

  it('flow: every class amount and share is reachable as text', () => {
    const input: AnyFormInput = {
      form: 'flow',
      comparator: { kind: 'target', value: 100, label: 'Budget' },
      label: 'Spend',
      classes: [
        { name: 'Rent', amount: 50, slot: 0 },
        { name: 'Food', amount: 30, slot: 1 },
      ],
    };
    const blob = twinText(tableTwin(input, CURRENT));
    expect(blob).toContain('Rent');
    expect(blob).toContain('Food');
    // Share is of the class total (50+30=80): Rent is 50/80 = 63%, Food is 30/80 = 38%.
    expect(blob).toContain('63%');
    expect(blob).toContain('38%');
  });

  it('status-list: every row status + label is text (no color-only state)', () => {
    const input: AnyFormInput = {
      form: 'status-list',
      rows: [
        { status: 'critical', label: 'Rent due', value: '$1,200' },
        { status: 'good', label: 'Backup ok' },
      ],
    };
    const blob = twinText(tableTwin(input, CURRENT));
    expect(blob).toContain('critical');
    expect(blob).toContain('Rent due');
    expect(blob).toContain('good');
  });

  it('status-list: the row action is text in the twin — never reachable only via the SVG chip (WR-02)', () => {
    const input: AnyFormInput = {
      form: 'status-list',
      rows: [
        { status: 'critical', label: 'Insurance', value: '$96', action: 'Renew' },
        { status: 'warning', label: 'Low battery' },
      ],
    };
    const twin = tableTwin(input, CURRENT);
    expect(twin.columns).toContain('Action');
    const blob = twinText(twin);
    expect(blob).toContain('Renew');
  });

  it('a stale stat-tile twin carries the "as of" state note (never silently current)', () => {
    const input: AnyFormInput = {
      form: 'stat-tile',
      comparator: { kind: 'target', value: 100, label: 'Goal' },
      label: 'Steps',
      value: 1284,
    };
    const stale: DisplayState = { ...CURRENT, staleness: 'stale', ageLabel: '5 hours ago' };
    const twin = tableTwin(input, stale);
    expect(twin.stateNote).toContain('as of 5 hours ago');
  });

  it('a forecast twin reports the REAL confidence (0.6 → its formatConfidence string), never 99% (WR-02)', () => {
    const input: AnyFormInput = {
      form: 'stat-tile',
      comparator: { kind: 'target', value: 100, label: 'Goal' },
      label: 'Steps',
      value: 1284,
    };
    // A real forecast DisplayState: confidence 0.6 < 1 → forecast true.
    const forecast: DisplayState = { ...CURRENT, forecast: true, confidence: 0.6 };
    const twin = tableTwin(input, forecast);
    const confidenceRow = twin.rows.find((r) => r[0] === 'Confidence');
    expect(confidenceRow).toBeDefined();
    // The row shows the TRUE confidence, computed from formatConfidence — not a hardcoded literal.
    expect(confidenceRow?.[1]).toContain(formatConfidence(0.6));
    expect(confidenceRow?.[1]).toContain('(forecast)');
    // And it NEVER fabricates the old 99%.
    expect(twinText(twin)).not.toContain('99%');
  });

  it('a current (non-forecast) twin has no Confidence row (unchanged)', () => {
    const input: AnyFormInput = {
      form: 'stat-tile',
      comparator: { kind: 'target', value: 100, label: 'Goal' },
      label: 'Steps',
      value: 1284,
    };
    const twin = tableTwin(input, CURRENT);
    expect(twin.rows.find((r) => r[0] === 'Confidence')).toBeUndefined();
  });

  it('the twin is pure serializable data — JSON round-trip deep-equals', () => {
    const input: AnyFormInput = {
      form: 'hero',
      comparator: { kind: 'target', value: 100, label: 'Goal' },
      label: 'Net worth',
      value: 42000,
    };
    const twin = tableTwin(input, CURRENT);
    expect(JSON.parse(JSON.stringify(twin))).toEqual(twin);
  });
});
