/**
 * GALLERY_FIXTURES — the deterministic specimen inputs for the forms gallery (D-02/D-03).
 *
 * These are the NORMATIVE subject of the Plan-04 visual-regression matrix and axe scan. Every value
 * is a fixed constant: there is NO ambient clock read anywhere in this file (the determinism rule —
 * these drive the pixel baselines, so reading the wall clock would make the baselines
 * non-reproducible). Each fixture that depends on "now" carries a FIXED `nowMs` (`FIXED_NOW_MS`) and
 * fixed observed/cadence instants, so `computeDisplayState` is a pure function of constants here.
 *
 * Coverage obligations:
 *   - every form (nine + hero) has at least one specimen, typed against its `*Input` contract;
 *   - every one of the nine `SignalValue` kinds (scalar/money/duration/enum/bool/interval/geo/text/
 *     ref) is represented in the specimen set (D-02) — tracked by `SIGNAL_VALUE_KINDS_COVERED`;
 *   - every data state (normal / forecast / stale / error / provisional) is represented (D-03),
 *     expressed as `DisplayStateArgs` the card resolves via `computeDisplayState(FIXED_NOW_MS)`.
 */

import type {
  ArcMeterInput,
  BaselineBandInput,
  BulletInput,
  DisplayStateArgs,
  FlowInput,
  FormId,
  HeatGridInput,
  HeroInput,
  HorizonStripInput,
  SizeTier,
  SparklineInput,
  StatTileInput,
  StatusListInput,
} from '@widgethub/forms';

/**
 * The single fixed "now" every time-dependent fixture is computed against (determinism). A literal
 * epoch-ms constant — `2026-06-15T12:00:00.000Z` — NOT a parsed or ambient clock value, so the
 * pixel baselines in Plan 04 are reproducible byte-for-byte.
 */
export const FIXED_NOW_MS = 1_781_524_800_000;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The five data states a specimen can be in, used to label the card and build its DisplayStateArgs. */
export type DataStateName = 'normal' | 'forecast' | 'stale' | 'error' | 'provisional';

export const DATA_STATE_NAMES: readonly DataStateName[] = [
  'normal',
  'forecast',
  'stale',
  'error',
  'provisional',
] as const;

/**
 * Build the `DisplayStateArgs` for a given data state, all relative to `FIXED_NOW_MS` with a fixed
 * one-hour cadence. These are pure constants — the card calls `computeDisplayState(args)` to resolve
 * staleness/forecast/provisional/error for the specimen's treatment (opacity, dash, age chip).
 */
export function displayArgsFor(state: DataStateName): DisplayStateArgs {
  const cadenceMs = HOUR;
  const base = {
    cadenceMs,
    nowMs: FIXED_NOW_MS,
    confidence: 1,
    inSegmentObs: 30,
    sourceError: false,
  };
  switch (state) {
    case 'normal':
      return { ...base, observedAtMs: FIXED_NOW_MS - 5 * MINUTE };
    case 'forecast':
      // confidence < 1 → forecast treatment (dashed data line); observed ahead of now (a forecast).
      return { ...base, observedAtMs: FIXED_NOW_MS + 6 * HOUR, confidence: 0.6 };
    case 'stale':
      // > 2x cadence old → stale (age chip + 60% opacity). "A stale number must never read current."
      return { ...base, observedAtMs: FIXED_NOW_MS - 3 * HOUR };
    case 'error':
      // source error → last-known value still shown, flagged.
      return { ...base, observedAtMs: FIXED_NOW_MS - 2 * DAY, sourceError: true };
    case 'provisional':
      // < 7 in-segment observations → provisional (not enough history for a baseline yet).
      return { ...base, observedAtMs: FIXED_NOW_MS - 15 * MINUTE, inSegmentObs: 3 };
  }
}

/**
 * The nine SignalValue kinds this fixture set exercises (D-02). The gallery captions name the kind so
 * a reviewer can see every envelope shape renders. This is a documentation+coverage constant, not a
 * runtime switch — the forms consume already-projected numbers, not raw SignalValues.
 */
export const SIGNAL_VALUE_KINDS_COVERED = [
  'scalar', // stat-tile value, arc-meter value, hero value
  'money', // flow amounts (minor-unit money projected to a major figure for display)
  'duration', // sparkline of session durations (ms series)
  'enum', // status-list rows keyed by an enum status
  'bool', // status-list on/off (good vs serious) rows
  'interval', // horizon-strip event [startsAt, endsAt] intervals
  'geo', // heat-grid day×hour cells stand in for a geo/positional pattern
  'text', // status-list labels / horizon-strip event labels
  'ref', // status-list row actions reference an external item
] as const;

/** The size tiers each form is enumerated across (FORM-04 degradation made visible via `ladder`). */
export const GALLERY_TIERS: readonly SizeTier[] = [
  'hero',
  'primary',
  'standard',
  'compact',
  'shelved',
] as const;

/**
 * One form's fixture: its id and the typed `*Input` the (Plan-02) builder consumes. Kept as a
 * discriminated set so the card wiring can hand the right input to the right builder once the
 * builders are importable (see builders.ts). The `caption` names the SignalValue kinds and scenario
 * for the gallery reviewer.
 */
export interface FormFixtures {
  readonly formId: FormId;
  readonly caption: string;
  readonly statTile?: StatTileInput;
  readonly bullet?: BulletInput;
  readonly arcMeter?: ArcMeterInput;
  readonly sparkline?: SparklineInput;
  readonly baselineBand?: BaselineBandInput;
  readonly horizonStrip?: HorizonStripInput;
  readonly flow?: FlowInput;
  readonly heatGrid?: HeatGridInput;
  readonly statusList?: StatusListInput;
  readonly hero?: HeroInput;
}

// ---- deterministic per-form inputs (all constants) ----

const statTileInput: StatTileInput = {
  label: 'Steps today',
  unit: 'count',
  value: 8412,
  delta: 1204,
  sparkline: [6200, 6900, 7100, 6800, 7400, 8100, 8412],
  comparator: { kind: 'priorPeriod', value: 7208, period: 'yesterday' },
};

const bulletInput: BulletInput = {
  label: 'Monthly savings',
  unit: 'USD',
  actual: 420,
  max: 600,
  bands: [
    { upTo: 300, tone: 'serious' },
    { upTo: 500, tone: 'warning' },
    { upTo: 600, tone: 'good' },
  ],
  comparator: { kind: 'target', value: 500, label: 'Goal' },
};

const arcMeterInput: ArcMeterInput = {
  label: 'Battery health',
  unit: '%',
  value: 72,
  min: 0,
  max: 100,
  comparator: { kind: 'normative', band: [80, 100], label: 'Healthy' },
};

const sparklineInput: SparklineInput = {
  label: 'Session length',
  unit: 'ms',
  series: [320_000, 410_000, 380_000, 455_000, 402_000, 390_000, 465_000],
  band: [350_000, 450_000],
  comparator: { kind: 'baseline', envelope: [350_000, 450_000], label: 'Typical' },
};

const baselineBandInput: BaselineBandInput = {
  label: 'Resting heart rate',
  unit: 'bpm',
  series: [61, 60, 62, 59, 63, 61, 64],
  envelope: [
    { lo: 58, hi: 66 },
    { lo: 58, hi: 66 },
    { lo: 57, hi: 65 },
    { lo: 57, hi: 65 },
    { lo: 58, hi: 66 },
    { lo: 58, hi: 66 },
    { lo: 58, hi: 66 },
  ],
  comparator: { kind: 'baseline', envelope: [58, 66], label: 'Your normal' },
};

const horizonStripInput: HorizonStripInput = {
  nowMs: FIXED_NOW_MS,
  events: [
    { startsAt: FIXED_NOW_MS + 2 * HOUR, endsAt: FIXED_NOW_MS + 3 * HOUR, label: 'Standup' },
    { startsAt: FIXED_NOW_MS + 6 * HOUR, endsAt: FIXED_NOW_MS + 7 * HOUR, label: 'Design review' },
    { startsAt: FIXED_NOW_MS + 26 * HOUR, endsAt: FIXED_NOW_MS + 27 * HOUR, label: 'Dentist' },
  ],
};

const flowInput: FlowInput = {
  label: 'Spending by category',
  unit: 'USD',
  classes: [
    { name: 'Rent', amount: 1800, slot: 1 },
    { name: 'Groceries', amount: 620, slot: 2 },
    { name: 'Transport', amount: 240, slot: 3 },
    { name: 'Dining', amount: 180, slot: 4 },
    { name: 'Other', amount: 160, slot: 5 },
  ],
  comparator: { kind: 'priorPeriod', value: 2820, period: 'last month' },
};

const heatGridInput: HeatGridInput = {
  rows: 7,
  cols: 24,
  comparator: { kind: 'baseline', envelope: [0, 1], label: 'Your pattern' },
  label: 'Activity by day × hour',
  unit: 'count',
  cells: buildHeatCells(),
};

/** Deterministic day×hour intensity field (a fixed pseudo-pattern, no RNG, no clock). */
function buildHeatCells(): HeatGridInput['cells'] {
  const cells: { row: number; col: number; intensity: number }[] = [];
  for (let row = 0; row < 7; row += 1) {
    for (let col = 0; col < 24; col += 1) {
      // A smooth, reproducible bump centred on mid-week mornings — pure arithmetic of the indices.
      const dayWeight = 1 - Math.abs(row - 3) / 4;
      const hourWeight = Math.max(0, 1 - Math.abs(col - 9) / 9);
      const intensity = Math.round(dayWeight * hourWeight * 100) / 100;
      cells.push({ row, col, intensity });
    }
  }
  return cells;
}

const statusListInput: StatusListInput = {
  rows: [
    { status: 'critical', label: 'Passport expires in 11 days', value: '11 d', action: 'Renew' },
    { status: 'serious', label: 'Credit card payment due', value: '$340', action: 'Pay' },
    { status: 'warning', label: 'Storage 86% full', value: '86%' },
    { status: 'good', label: 'Backups current', value: 'OK' },
  ],
};

const heroInput: HeroInput = {
  label: 'Net worth',
  unit: 'USD',
  value: 184_250,
  comparator: { kind: 'priorPeriod', value: 171_900, period: 'last quarter' },
};

/**
 * The full fixture table — one entry per form, carrying the single typed input that form's builder
 * consumes. Captions name the SignalValue kinds exercised so the enumeration is self-documenting.
 */
export const GALLERY_FIXTURES: readonly FormFixtures[] = [
  {
    formId: 'stat-tile',
    caption: 'scalar value + signed delta vs prior period',
    statTile: statTileInput,
  },
  {
    formId: 'bullet',
    caption: 'scalar actual vs target tick + qualitative bands (money)',
    bullet: bulletInput,
  },
  {
    formId: 'arc-meter',
    caption: 'scalar fill in a bounded range vs a normative band',
    arcMeter: arcMeterInput,
  },
  {
    formId: 'sparkline',
    caption: 'duration (ms) series shape vs a typical band',
    sparkline: sparklineInput,
  },
  {
    formId: 'baseline-band',
    caption: 'scalar line vs a personal-baseline envelope',
    baselineBand: baselineBandInput,
  },
  {
    formId: 'horizon-strip',
    caption: 'interval events (text labels) on a timeline — "what is coming?"',
    horizonStrip: horizonStripInput,
  },
  {
    formId: 'flow',
    caption: 'money amounts across ≤7 classes then Other',
    flow: flowInput,
  },
  {
    formId: 'heat-grid',
    caption: 'geo/positional day × hour intensity pattern',
    heatGrid: heatGridInput,
  },
  {
    formId: 'status-list',
    caption: 'enum/bool status rows with text labels and ref actions — "what needs me?"',
    statusList: statusListInput,
  },
  {
    formId: 'hero',
    caption: 'the largest scalar on a board, mandatory comparator',
    hero: heroInput,
  },
] as const;
