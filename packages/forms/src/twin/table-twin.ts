/**
 * The lossless table-twin text model (FORM-06 / D-08, ACCESSIBILITY.md "Every form has a table-view
 * twin — no value is reachable only through a chart, color, or tooltip").
 *
 * `tableTwin(input, display)` returns a `TwinModel`: a caption + columns + rows where EVERY value a
 * form encodes appears as TEXT — series values with units and periods, the comparator rendered in
 * words (target / baseline / "vs the named period" / typical), signed deltas, and the display state
 * in words ("as of 2 hours ago", "forecast", "provisional", "last updated … — last known value").
 *
 * The model is PURE serializable data (no view-framework imports, no DOM). Plan 03 renders it as an
 * HTML table element (the one place `tabular-nums` applies — numbers aligning vertically in rows).
 * The losslessness proof is a round-trip test: for a fixture exercising every SignalValue kind, the
 * twin contains each value's formatValue() string, so nothing a form shows is chart-only.
 */

import type { SignalValue } from '@widgethub/core';
import { compact } from '../format/compact.js';
import { formatConfidence, formatValue } from '../format/value.js';
import type {
  ArcMeterInput,
  BaselineBandInput,
  BulletInput,
  ComparatorSpec,
  FlowInput,
  HeatGridInput,
  HeroInput,
  HorizonStripInput,
  SparklineInput,
  StatTileInput,
  StatusListInput,
} from '../forms/types.js';
import type { DisplayState } from '../staleness/display-state.js';

/** The serializable twin: a caption, column headers, text rows, and a one-line state note. */
export interface TwinModel {
  readonly caption: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
  /** The display state in words, or null when the form is current/live with no caveat. */
  readonly stateNote: string | null;
}

/** Render a unit suffix (" bpm") or empty string. */
const unitText = (unit?: string | null): string =>
  unit !== undefined && unit !== null ? ` ${unit}` : '';

/** A scalar value with its unit, via compact() so large numbers read as the form shows them. */
const valueWithUnit = (n: number, unit?: string | null): string => `${compact(n)}${unitText(unit)}`;

/** Render the comparator IN WORDS per its kind — the "compared to what?" made explicit text. */
export const comparatorInWords = (c: ComparatorSpec, unit?: string | null): string => {
  switch (c.kind) {
    case 'target':
      return `${c.label}: ${valueWithUnit(c.value, unit)}`;
    case 'baseline':
      return `${c.label}: ${valueWithUnit(c.envelope[0], unit)}–${valueWithUnit(c.envelope[1], unit)}`;
    case 'priorPeriod':
      return `vs ${c.period}: ${valueWithUnit(c.value, unit)}`;
    case 'normative':
      return `typical: ${valueWithUnit(c.band[0], unit)}–${valueWithUnit(c.band[1], unit)}`;
  }
};

/** A signed delta string ("+12" / "-3" / "0"). */
const signedDelta = (delta: number): string => (delta > 0 ? `+${delta}` : String(delta));

/**
 * The display state rendered IN WORDS — the FORM-05 states as text so a stale/forecast/provisional/
 * error form is never silently mistaken for current (the twin is the a11y path that carries them):
 *   - stale       → "as of {age}"
 *   - error       → "last updated {age} — showing last known value"
 *   - forecast    → "forecast"
 *   - provisional → "provisional"
 * Multiple states join with "; ". Returns null when the form is current/live with no caveat.
 */
export const stateInWords = (display: DisplayState): string | null => {
  const notes: string[] = [];
  if (display.error && display.ageLabel !== null) {
    notes.push(`last updated ${display.ageLabel} — showing last known value`);
  } else if (display.staleness === 'stale' && display.ageLabel !== null) {
    notes.push(`as of ${display.ageLabel}`);
  }
  if (display.forecast) notes.push('forecast');
  if (display.provisional) notes.push('provisional');
  return notes.length > 0 ? notes.join('; ') : null;
};

/** The union of every form input the twin can render (quantitative + non-quantitative). */
export type AnyFormInput =
  | ({ readonly form: 'stat-tile' } & StatTileInput)
  | ({ readonly form: 'hero' } & HeroInput)
  | ({ readonly form: 'bullet' } & BulletInput)
  | ({ readonly form: 'arc-meter' } & ArcMeterInput)
  | ({ readonly form: 'sparkline' } & SparklineInput)
  | ({ readonly form: 'baseline-band' } & BaselineBandInput)
  | ({ readonly form: 'flow' } & FlowInput)
  | ({ readonly form: 'heat-grid' } & HeatGridInput)
  | ({ readonly form: 'status-list' } & StatusListInput)
  | ({ readonly form: 'horizon-strip' } & HorizonStripInput);

/** Build a quantitative twin (value/series + comparator + delta), used by the single-value forms. */
const quantTwin = (
  caption: string,
  valueRows: readonly (readonly string[])[],
  comparator: ComparatorSpec,
  unit: string | null | undefined,
  display: DisplayState,
  delta?: number,
): TwinModel => {
  const rows: (readonly string[])[] = [...valueRows.map((r) => [...r])];
  rows.push(['Compared to', comparatorInWords(comparator, unit)]);
  if (delta !== undefined) {
    rows.push(['Change', `${signedDelta(delta)} vs comparator`]);
  }
  if (display.forecast)
    rows.push(['Confidence', `${formatConfidence(display.confidence)} (forecast)`]);
  return { caption, columns: ['Field', 'Value'], rows, stateNote: stateInWords(display) };
};

/** Render a lossless table twin for ANY form. Every encoded value appears as text. */
export const tableTwin = (input: AnyFormInput, display: DisplayState): TwinModel => {
  switch (input.form) {
    case 'stat-tile':
      return quantTwin(
        input.label,
        [['Now', valueWithUnit(input.value, input.unit)]],
        input.comparator,
        input.unit,
        display,
        input.delta,
      );
    case 'hero':
      return quantTwin(
        input.label,
        [['Now', valueWithUnit(input.value, input.unit)]],
        input.comparator,
        input.unit,
        display,
      );
    case 'arc-meter':
      return quantTwin(
        input.label,
        [
          ['Value', valueWithUnit(input.value, input.unit)],
          [
            'Range',
            `${valueWithUnit(input.min, input.unit)}–${valueWithUnit(input.max, input.unit)}`,
          ],
        ],
        input.comparator,
        input.unit,
        display,
      );
    case 'bullet':
      return quantTwin(
        input.label,
        [
          ['Actual', valueWithUnit(input.actual, input.unit)],
          ['Max', valueWithUnit(input.max, input.unit)],
          ...input.bands.map((b, i): readonly string[] => [
            `Band ${i + 1} (${b.tone})`,
            `up to ${valueWithUnit(b.upTo, input.unit)}`,
          ]),
        ],
        input.comparator,
        input.unit,
        display,
      );
    case 'sparkline': {
      const rows: (readonly string[])[] = input.series.map((v, i) => [
        `Point ${i + 1}`,
        valueWithUnit(v, input.unit),
      ]);
      if (input.band !== undefined) {
        rows.push([
          'Baseline band',
          `${valueWithUnit(input.band[0], input.unit)}–${valueWithUnit(input.band[1], input.unit)}`,
        ]);
      }
      return quantTwin(input.label, rows, input.comparator, input.unit, display);
    }
    case 'baseline-band': {
      const rows: (readonly string[])[] = input.series.map((v, i) => [
        `Point ${i + 1}`,
        valueWithUnit(v, input.unit),
      ]);
      input.envelope.forEach((e, i) => {
        rows.push([
          `Normal ${i + 1}`,
          `${valueWithUnit(e.lo, input.unit)}–${valueWithUnit(e.hi, input.unit)}`,
        ]);
      });
      return quantTwin(input.label, rows, input.comparator, input.unit, display);
    }
    case 'flow': {
      const total = input.classes.reduce((s, c) => s + c.amount, 0) || 1;
      const rows: (readonly string[])[] = input.classes
        .slice()
        .sort((a, b) => a.slot - b.slot)
        .map((c): readonly string[] => [
          c.name,
          `${valueWithUnit(c.amount, input.unit)} (${Math.round((c.amount / total) * 100)}%)`,
        ]);
      return quantTwin(input.label, rows, input.comparator, input.unit, display);
    }
    case 'heat-grid': {
      const rows: (readonly string[])[] = input.cells.map((c): readonly string[] => [
        `r${c.row} c${c.col}`,
        valueWithUnit(c.intensity, input.unit),
      ]);
      return quantTwin(input.label, rows, input.comparator, input.unit, display);
    }
    case 'status-list': {
      // The action chip is face-rendered inside a role="img" SVG, so the twin MUST carry it as
      // text too — otherwise it is a value reachable only through a chart (FORM-06 / D-08, WR-02).
      const rows: (readonly string[])[] = input.rows.map((r): readonly string[] => [
        r.status,
        r.label,
        r.value ?? '',
        r.action ?? '',
      ]);
      return {
        caption: 'Needs attention',
        columns: ['Status', 'Item', 'Value', 'Action'],
        rows,
        stateNote: stateInWords(display),
      };
    }
    case 'horizon-strip': {
      const rows: (readonly string[])[] = input.events.map((e): readonly string[] => [
        e.label,
        `${e.startsAt}`,
        `${e.endsAt}`,
      ]);
      return {
        caption: 'Upcoming',
        columns: ['Event', 'Starts (epoch ms)', 'Ends (epoch ms)'],
        rows,
        stateNote: stateInWords(display),
      };
    }
  }
};

/**
 * A raw-series twin for any SignalValue series (PRD §16: where a form discloses smoothing, the raw
 * series must be reachable in the twin). Every SignalValue kind renders via formatValue — this is
 * the losslessness backbone proven by the round-trip test across all nine kinds.
 */
export const signalSeriesTwin = (
  caption: string,
  series: readonly {
    readonly label: string;
    readonly value: SignalValue;
    readonly unit?: string | null;
  }[],
  display: DisplayState,
): TwinModel => ({
  caption,
  columns: ['When', 'Value'],
  rows: series.map((s): readonly string[] => [s.label, formatValue(s.value, s.unit)]),
  stateNote: stateInWords(display),
});
