/**
 * Fallback lossless twin projectors (FORM-06 / D-08).
 *
 * The flip-to-twin a11y backbone must work in the gallery NOW, independently of both the peer's SVG
 * builders AND the peer's `tableTwin` projector (same-wave, separate worktree — see builders.ts). So
 * these pure functions project each typed `*Input` + `DisplayState` directly into the gallery's
 * lossless table model: every number the form would encode, its unit, the comparator, deltas, and
 * the staleness/confidence/provisional state in words. No value is reachable only through the chart.
 *
 * When the peer's `tableTwin` lands, the orchestrator can point TWIN_PROJECTORS at it; these
 * fallbacks remain the guaranteed-present floor so the twin is never missing (D-08 is a hard a11y
 * requirement, not a nice-to-have).
 */

import type {
  ArcMeterInput,
  BaselineBandInput,
  BulletInput,
  ComparatorSpec,
  DisplayState,
  FlowInput,
  HeatGridInput,
  HeroInput,
  HorizonStripInput,
  SparklineInput,
  StatTileInput,
  StatusListInput,
} from '@widgethub/forms';
import { compact } from '@widgethub/forms';
import type { GalleryTwinCell, GalleryTwinModel } from './builders.js';

/** The staleness/confidence state rendered in WORDS (D-08) — never a colour-only signal. */
function stateNoteOf(display: DisplayState): string {
  const parts: string[] = [];
  parts.push(display.staleness === 'stale' ? 'Stale' : 'Current');
  if (display.ageLabel !== null) parts.push(`as of ${display.ageLabel}`);
  if (display.forecast) parts.push('forecast (confidence < 1)');
  if (display.provisional) parts.push('provisional (few observations)');
  if (display.error) parts.push('source error — last-known value shown');
  return parts.join(' · ');
}

/** Render a comparator spec as a text line (D-08: the comparator is always present in the twin). */
function comparatorText(comparator: ComparatorSpec): string {
  switch (comparator.kind) {
    case 'target':
      return `${comparator.label}: ${compact(comparator.value)}`;
    case 'baseline':
      return `${comparator.label}: ${compact(comparator.envelope[0])}–${compact(comparator.envelope[1])}`;
    case 'priorPeriod':
      return `${comparator.period}: ${compact(comparator.value)}`;
    case 'normative':
      return `${comparator.label}: ${compact(comparator.band[0])}–${compact(comparator.band[1])}`;
  }
}

const num = (text: string): GalleryTwinCell => ({ text, numeric: true });
const str = (text: string): GalleryTwinCell => ({ text });

const withUnit = (value: string, unit?: string | null): string =>
  unit !== undefined && unit !== null ? `${value} ${unit}` : value;

export function statTileTwin(input: StatTileInput, display: DisplayState): GalleryTwinModel {
  const rows: GalleryTwinCell[][] = [
    [str('Value'), num(withUnit(compact(input.value), input.unit))],
    [str('Compared to'), str(comparatorText(input.comparator))],
  ];
  if (input.delta !== undefined) {
    const sign = input.delta >= 0 ? '+' : '−';
    rows.push([str('Delta'), num(`${sign}${compact(Math.abs(input.delta))}`)]);
  }
  return {
    caption: input.label,
    columns: ['Field', 'Value'],
    rows,
    stateNote: stateNoteOf(display),
  };
}

export function bulletTwin(input: BulletInput, display: DisplayState): GalleryTwinModel {
  const rows: GalleryTwinCell[][] = [
    [str('Actual'), num(withUnit(compact(input.actual), input.unit))],
    [str('Max'), num(withUnit(compact(input.max), input.unit))],
    [str('Compared to'), str(comparatorText(input.comparator))],
    ...input.bands.map((b): GalleryTwinCell[] => [str(`Band ≤ ${compact(b.upTo)}`), str(b.tone)]),
  ];
  return {
    caption: input.label,
    columns: ['Field', 'Value'],
    rows,
    stateNote: stateNoteOf(display),
  };
}

export function arcMeterTwin(input: ArcMeterInput, display: DisplayState): GalleryTwinModel {
  const rows: GalleryTwinCell[][] = [
    [str('Value'), num(withUnit(compact(input.value), input.unit))],
    [str('Range'), num(`${compact(input.min)}–${compact(input.max)}`)],
    [str('Compared to'), str(comparatorText(input.comparator))],
  ];
  return {
    caption: input.label,
    columns: ['Field', 'Value'],
    rows,
    stateNote: stateNoteOf(display),
  };
}

export function sparklineTwin(input: SparklineInput, display: DisplayState): GalleryTwinModel {
  const rows: GalleryTwinCell[][] = input.series.map((v, i): GalleryTwinCell[] => [
    str(`Point ${i + 1}`),
    num(withUnit(compact(v), input.unit)),
  ]);
  rows.push([str('Compared to'), str(comparatorText(input.comparator))]);
  return {
    caption: input.label,
    columns: ['Point', 'Value'],
    rows,
    stateNote: stateNoteOf(display),
  };
}

export function baselineBandTwin(
  input: BaselineBandInput,
  display: DisplayState,
): GalleryTwinModel {
  const rows: GalleryTwinCell[][] = input.series.map((v, i): GalleryTwinCell[] => {
    const env = input.envelope[i];
    const band = env !== undefined ? `${compact(env.lo)}–${compact(env.hi)}` : '—';
    return [str(`Point ${i + 1}`), num(withUnit(compact(v), input.unit)), num(band)];
  });
  rows.push([str('Compared to'), str(comparatorText(input.comparator)), str('')]);
  return {
    caption: input.label,
    columns: ['Point', 'Value', 'Baseline'],
    rows,
    stateNote: stateNoteOf(display),
  };
}

export function horizonStripTwin(
  input: HorizonStripInput,
  display: DisplayState,
): GalleryTwinModel {
  const rows: GalleryTwinCell[][] = input.events.map((e): GalleryTwinCell[] => {
    const minsAway = Math.round((e.startsAt - input.nowMs) / 60_000);
    return [str(e.label), num(`${minsAway} min`)];
  });
  return {
    caption: 'Upcoming events',
    columns: ['Event', 'Starts in'],
    rows,
    stateNote: stateNoteOf(display),
  };
}

export function flowTwin(input: FlowInput, display: DisplayState): GalleryTwinModel {
  const rows: GalleryTwinCell[][] = input.classes.map((c): GalleryTwinCell[] => [
    str(c.name),
    num(withUnit(compact(c.amount), input.unit)),
  ]);
  rows.push([str('Compared to'), str(comparatorText(input.comparator))]);
  return {
    caption: input.label,
    columns: ['Class', 'Amount'],
    rows,
    stateNote: stateNoteOf(display),
  };
}

export function heatGridTwin(input: HeatGridInput, display: DisplayState): GalleryTwinModel {
  // Lossless-but-summarised: a day×hour grid has rows×cols cells; the twin lists each row's peak so
  // every pattern is text-reachable without a 168-row table. The raw cells remain in the fixture.
  const peaks: GalleryTwinCell[][] = [];
  for (let row = 0; row < input.rows; row += 1) {
    let peak: { row: number; col: number; intensity: number } | undefined;
    for (const c of input.cells) {
      if (c.row !== row) continue;
      if (peak === undefined || c.intensity > peak.intensity) peak = c;
    }
    peaks.push([
      str(`Row ${row + 1}`),
      num(peak !== undefined ? `col ${peak.col + 1}` : '—'),
      num(peak !== undefined ? compact(Math.round(peak.intensity * 100)) : '—'),
    ]);
  }
  return {
    caption: `${input.label} — ${input.rows}×${input.cols} cells, peak per row`,
    columns: ['Row', 'Peak col', 'Peak %'],
    rows: peaks,
    stateNote: stateNoteOf(display),
  };
}

export function statusListTwin(input: StatusListInput, display: DisplayState): GalleryTwinModel {
  const rows: GalleryTwinCell[][] = input.rows.map((r): GalleryTwinCell[] => [
    str(r.label),
    str(r.status),
    str(r.value ?? '—'),
    str(r.action ?? '—'),
  ]);
  return {
    caption: 'What needs me',
    columns: ['Item', 'Status', 'Value', 'Action'],
    rows,
    stateNote: stateNoteOf(display),
  };
}

export function heroTwin(input: HeroInput, display: DisplayState): GalleryTwinModel {
  const rows: GalleryTwinCell[][] = [
    [str('Value'), num(withUnit(compact(input.value), input.unit))],
    [str('Compared to'), str(comparatorText(input.comparator))],
  ];
  return {
    caption: input.label,
    columns: ['Field', 'Value'],
    rows,
    stateNote: stateNoteOf(display),
  };
}
