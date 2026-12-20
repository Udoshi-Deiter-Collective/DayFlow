/**
 * Watch data → Phase 3 form inputs (research Pattern 1, D-32, ADR-0009). Pure: every instant comes
 * in as `nowMs`, so the grid (05-19), spread (05-21) and hero render real forms without a clock.
 * Output is `AnyFormInput` — nine forms plus the hero; pie, donut and dual-axis are unreachable.
 * Every quantitative input carries a labelled comparator; samples bind to a status-list labelled
 * "Sample" with no comparator, so they cannot pose as measured data (T-05-09-02).
 */

import type { AnyFormInput, ComparatorSpec } from '@dayflow/forms';
import type { PublisherMixRow, TopicVolumeRow } from '@dayflow/store';

export type CardTier = 'hero' | 'primary' | 'standard' | 'compact';

export interface DeskCardData {
  readonly kind: 'desk';
  readonly desk: string;
  readonly label: string;
  readonly nowMs: number;
  readonly hourly: readonly TopicVolumeRow[];
  readonly publishers: readonly PublisherMixRow[];
  readonly windowHours: number;
  readonly historyDays: number;
}

export interface WeatherDayCardData {
  readonly kind: 'weather-day';
  readonly nowMs: number;
  readonly sunriseMs: number | null;
  readonly sunsetMs: number | null;
  readonly moonPhaseFraction: number | null;
  readonly holidays: readonly { readonly name: string; readonly atMs: number }[];
  readonly conditions: string | null;
  readonly temperatureC: number | null;
}

export interface SampleCardData {
  readonly kind: 'sample';
  readonly label: string;
  readonly note: string;
}

export type WatchCardData = DeskCardData | WeatherDayCardData | SampleCardData;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const HOURS_PER_DAY = 24;
const MAX_HISTORY_DAYS = 28;
const HEAT_DAYS = 7;
const PROVISIONAL_DAYS = 7;
const MAX_WINDOW_HOURS = HEAT_DAYS * HOURS_PER_DAY;
const TOP_PUBLISHERS = 5;
const MAX_PUBLISHER_NAME = 80;
const HOLIDAY_HORIZON_DAYS = 30;
const BULLET_HEADROOM = 1.5;
const BULLET_WARNING = 1.25;

const MOON_PHASE_NAMES = [
  'New moon',
  'Waxing crescent',
  'First quarter',
  'Waxing gibbous',
  'Full moon',
  'Waning gibbous',
  'Last quarter',
  'Waning crescent',
] as const;

/** Coarse phase name by eighths — same `floor(fraction × 8)` rule as the solar-lunar connector. */
export const moonPhaseName = (fraction: number): string => {
  const unit = ((fraction % 1) + 1) % 1;
  const index = Math.floor(unit * MOON_PHASE_NAMES.length) % MOON_PHASE_NAMES.length;
  return MOON_PHASE_NAMES[index] ?? 'New moon';
};

/** Nearest-rank percentile on a sorted copy; 0 for an empty sample. */
const percentile = (values: readonly number[], p: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1] ?? 0;
};

const envelopeOf = (values: readonly number[]): readonly [number, number] => [
  percentile(values, 10),
  percentile(values, 90),
];

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const range = (count: number, map: (i: number) => number): readonly number[] =>
  Array.from({ length: Math.max(0, count) }, (_, i) => map(i));

interface DeskStats {
  readonly counts: ReadonlyMap<number, number>;
  readonly nowHour: number;
  readonly windowHours: number;
  readonly days: number;
  readonly observedDays: number;
  readonly provisional: boolean;
}

const deskStats = (data: DeskCardData): DeskStats => {
  const counts = new Map<number, number>();
  for (const row of data.hourly) {
    if (row.desk === data.desk) counts.set(row.hour, (counts.get(row.hour) ?? 0) + row.n);
  }
  const rawWindow = Number.isFinite(data.windowHours) ? Math.floor(data.windowHours) : 1;
  const observedDays = Number.isFinite(data.historyDays)
    ? Math.max(0, Math.floor(data.historyDays))
    : 0;
  return {
    counts,
    nowHour: Math.floor(data.nowMs / HOUR_MS),
    windowHours: Math.min(MAX_WINDOW_HOURS, Math.max(1, rawWindow)),
    days: Math.min(MAX_HISTORY_DAYS, Math.max(1, observedDays)),
    observedDays,
    provisional: observedDays < PROVISIONAL_DAYS,
  };
};

const hourCount = (stats: DeskStats, hour: number): number => stats.counts.get(hour) ?? 0;

/** Sum of the `length` hours ending at (and including) `endHour`. */
const sumHours = (stats: DeskStats, endHour: number, length: number): number =>
  range(length, (i) => hourCount(stats, endHour - i)).reduce((s, n) => s + n, 0);

const windowNow = (stats: DeskStats): number => sumHours(stats, stats.nowHour, stats.windowHours);

/** The same window-of-day on each prior day in the history. */
const windowHistory = (stats: DeskStats): readonly number[] =>
  range(stats.days - 1, (i) =>
    sumHours(stats, stats.nowHour - (i + 1) * HOURS_PER_DAY, stats.windowHours),
  );

/** Trailing 24-hour totals, oldest → newest; the last entry is "today". */
const dailyTotals = (stats: DeskStats): readonly number[] =>
  range(stats.days, (i) =>
    sumHours(stats, stats.nowHour - (stats.days - 1 - i) * HOURS_PER_DAY, HOURS_PER_DAY),
  );

/** Every hourly count before the last 24 h. */
const hourlyHistory = (stats: DeskStats): readonly number[] =>
  range((stats.days - 1) * HOURS_PER_DAY, (i) =>
    hourCount(stats, stats.nowHour - stats.days * HOURS_PER_DAY + 1 + i),
  );

const windowLabel = (data: DeskCardData, stats: DeskStats): string =>
  `${data.label} stories, last ${stats.windowHours} h`;

const windowComparator = (data: DeskCardData, stats: DeskStats): ComparatorSpec => ({
  kind: 'baseline',
  envelope: envelopeOf(windowHistory(stats)),
  label: `usual ${data.label} for this time of day${stats.provisional ? ' (still learning)' : ''}`,
});

type BaselineSpec = Extract<ComparatorSpec, { kind: 'baseline' }>;

const hourlyComparator = (data: DeskCardData, stats: DeskStats): BaselineSpec => ({
  kind: 'baseline',
  envelope: envelopeOf(hourlyHistory(stats)),
  label: `usual hourly ${data.label} stories`,
});

const deskHero = (data: DeskCardData, stats: DeskStats): AnyFormInput => ({
  form: 'hero',
  label: windowLabel(data, stats),
  value: windowNow(stats),
  comparator: stats.provisional
    ? {
        kind: 'priorPeriod',
        value: sumHours(stats, stats.nowHour - stats.windowHours, stats.windowHours),
        period: `previous ${stats.windowHours} h`,
      }
    : windowComparator(data, stats),
});

const deskCard = (data: DeskCardData, tier: CardTier): readonly AnyFormInput[] => {
  const stats = deskStats(data);
  if (tier === 'hero') return [deskHero(data, stats)];
  const tile: AnyFormInput = {
    form: 'stat-tile',
    label: windowLabel(data, stats),
    value: windowNow(stats),
    comparator: windowComparator(data, stats),
  };
  if (tier !== 'primary') return [tile];
  const hourly = hourlyComparator(data, stats);
  const spark: AnyFormInput = {
    form: 'sparkline',
    label: `${data.label} stories per hour, last 24 h`,
    series: range(HOURS_PER_DAY, (i) => hourCount(stats, stats.nowHour - 23 + i)),
    comparator: hourly,
    band: hourly.envelope,
  };
  return [tile, spark];
};

const deskBaselineBand = (data: DeskCardData, stats: DeskStats): AnyFormInput => {
  const totals = dailyTotals(stats);
  const [lo, hi] = envelopeOf(totals.slice(0, -1));
  return {
    form: 'baseline-band',
    label: `${data.label} stories per day, last ${stats.days} days`,
    series: totals,
    envelope: totals.map(() => ({ lo, hi })),
    comparator: { kind: 'baseline', envelope: [lo, hi], label: `usual ${data.label} day` },
  };
};

const deskHeatGrid = (data: DeskCardData, stats: DeskStats): AnyFormInput => {
  // Rows are trailing 24 h blocks a day apart: column c is one clock hour, never a future hour.
  const firstHour = stats.nowHour - HEAT_DAYS * HOURS_PER_DAY + 1;
  const cells = Array.from({ length: HEAT_DAYS * HOURS_PER_DAY }, (_, i) => ({
    row: Math.floor(i / HOURS_PER_DAY),
    col: i % HOURS_PER_DAY,
    intensity: hourCount(stats, firstHour + i),
  }));
  return {
    form: 'heat-grid',
    label: `${data.label} stories by hour, last 7 days`,
    cells,
    rows: HEAT_DAYS,
    cols: HOURS_PER_DAY,
    comparator: hourlyComparator(data, stats),
  };
};

const deskFlow = (data: DeskCardData): AnyFormInput => {
  const ordered = [...data.publishers].sort(
    (a, b) => b.n - a.n || byText(a.publisher, b.publisher),
  );
  const head = ordered.slice(0, TOP_PUBLISHERS).map((p, slot) => ({
    name: p.publisher.slice(0, MAX_PUBLISHER_NAME),
    amount: p.n,
    slot,
  }));
  const tail = ordered.slice(TOP_PUBLISHERS);
  const other = tail.reduce((s, p) => s + p.n, 0);
  const classes =
    tail.length > 0 ? [...head, { name: 'Other', amount: other, slot: TOP_PUBLISHERS }] : head;
  const total = ordered.reduce((s, p) => s + p.n, 0);
  return {
    form: 'flow',
    label: `${data.label} stories by publisher`,
    classes,
    comparator: { kind: 'target', value: total, label: `all ${data.label} stories` },
  };
};

const deskBullet = (data: DeskCardData, stats: DeskStats): AnyFormInput => {
  const totals = dailyTotals(stats);
  const usual = percentile(totals.slice(0, -1), 50);
  const today = totals[totals.length - 1] ?? 0;
  const max = Math.max(BULLET_HEADROOM * usual, today, 1);
  return {
    form: 'bullet',
    label: `${data.label} stories, last 24 h`,
    actual: today,
    max,
    bands: [
      { upTo: usual, tone: 'good' },
      { upTo: BULLET_WARNING * usual, tone: 'warning' },
      { upTo: max, tone: 'serious' },
    ],
    comparator: { kind: 'target', value: usual, label: `usual ${data.label} day` },
  };
};

const deskSpread = (data: DeskCardData): readonly AnyFormInput[] => {
  const stats = deskStats(data);
  if (stats.provisional) {
    const value = `${stats.observedDays} of ${PROVISIONAL_DAYS} days`;
    const row = { status: 'good', label: 'Still learning your usual', value } as const;
    return [deskHeatGrid(data, stats), deskFlow(data), { form: 'status-list', rows: [row] }];
  }
  return [
    deskBaselineBand(data, stats),
    deskHeatGrid(data, stats),
    deskFlow(data),
    deskBullet(data, stats),
  ];
};

/** Today's sun times, or null when either is missing or they are not in order. */
const sunTimes = (data: WeatherDayCardData): { rise: number; set: number } | null => {
  const { sunriseMs: rise, sunsetMs: set } = data;
  return rise !== null && set !== null && set > rise ? { rise, set } : null;
};

const weatherArc = (data: WeatherDayCardData): AnyFormInput | null => {
  const sun = sunTimes(data);
  if (sun === null) return null;
  return {
    form: 'arc-meter',
    label: 'Daylight elapsed',
    value: clamp01((data.nowMs - sun.rise) / (sun.set - sun.rise)),
    min: 0,
    max: 1,
    comparator: { kind: 'target', value: 1, label: 'sunset' },
  };
};

const nextHoliday = (data: WeatherDayCardData): { name: string; atMs: number } | null => {
  const horizon = data.nowMs + HOLIDAY_HORIZON_DAYS * DAY_MS;
  const upcoming = data.holidays
    .filter((h) => h.atMs + DAY_MS > data.nowMs && h.atMs <= horizon)
    .sort((a, b) => a.atMs - b.atMs || byText(a.name, b.name));
  return upcoming[0] ?? null;
};

const holidayPhrase = ({ name, atMs }: { name: string; atMs: number }, nowMs: number): string => {
  const days = atMs <= nowMs ? 0 : Math.ceil((atMs - nowMs) / DAY_MS);
  if (days === 0) return `${name} today`;
  if (days === 1) return `${name} tomorrow`;
  return `${name} in ${days} days`;
};

const weatherStatus = (data: WeatherDayCardData): AnyFormInput => {
  const holiday = nextHoliday(data);
  const temperature = data.temperatureC === null ? null : `${Math.round(data.temperatureC)} °C`;
  const now = [data.conditions, temperature].filter((p): p is string => p !== null && p !== '');
  const pairs: readonly (readonly [string, string])[] = [
    ...(data.moonPhaseFraction === null
      ? []
      : [['Moon', moonPhaseName(data.moonPhaseFraction)] as const]),
    [
      'Next holiday',
      holiday
        ? holidayPhrase(holiday, data.nowMs)
        : `None in the next ${HOLIDAY_HORIZON_DAYS} days`,
    ],
    ...(now.length > 0 ? [['Now', now.join(', ')] as const] : []),
  ];
  const rows = pairs.map(([label, value]) => ({ status: 'good' as const, label, value }));
  return { form: 'status-list', rows };
};

const weatherStrip = (data: WeatherDayCardData): AnyFormInput | null => {
  const sun = sunTimes(data);
  const holiday = nextHoliday(data);
  const point = (at: number, label: string) => ({ startsAt: at, endsAt: at, label });
  const events = [
    ...(sun === null ? [] : [point(sun.rise, 'Sunrise'), point(sun.set, 'Sunset')]),
    ...(holiday === null
      ? []
      : [{ ...point(holiday.atMs, holiday.name), endsAt: holiday.atMs + DAY_MS }]),
  ];
  return events.length > 0 ? { form: 'horizon-strip', events, nowMs: data.nowMs } : null;
};

const toHours = (ms: number): number => Math.round((ms / HOUR_MS) * 10) / 10;

const weatherHero = (data: WeatherDayCardData): AnyFormInput => {
  const sun = sunTimes(data);
  if (sun === null) return weatherStatus(data);
  return {
    form: 'hero',
    label: 'Daylight left',
    unit: 'h',
    value: toHours(Math.max(0, sun.set - Math.max(data.nowMs, sun.rise))),
    comparator: { kind: 'target', value: toHours(sun.set - sun.rise), label: "today's daylight" },
  };
};

const isForm = (input: AnyFormInput | null): input is AnyFormInput => input !== null;

const sampleStatus = (data: SampleCardData): AnyFormInput => ({
  form: 'status-list',
  rows: [
    { status: 'good', label: 'Sample', value: data.label },
    ...(data.note === '' ? [] : [{ status: 'good' as const, label: data.note }]),
  ],
});

/** The hero figure for a Watch; non-measurable Watches fall back to their status-list. */
export const bindHeroForm = (data: WatchCardData): AnyFormInput =>
  data.kind === 'desk'
    ? deskHero(data, deskStats(data))
    : data.kind === 'weather-day'
      ? weatherHero(data)
      : sampleStatus(data);

/** The forms a board card renders at a size tier. */
export const bindCardForms = (data: WatchCardData, tier: CardTier): readonly AnyFormInput[] => {
  if (tier === 'hero') return [bindHeroForm(data)];
  if (data.kind === 'desk') return deskCard(data, tier);
  if (data.kind === 'weather-day') return [weatherArc(data) ?? weatherStatus(data)];
  return [sampleStatus(data)];
};

/** The forms the full-screen spread renders for a Watch, in reading order. */
export const bindSpreadForms = (data: WatchCardData): readonly AnyFormInput[] => {
  if (data.kind === 'desk') return deskSpread(data);
  if (data.kind === 'weather-day') {
    return [weatherArc(data), weatherStrip(data), weatherStatus(data)].filter(isForm);
  }
  return [sampleStatus(data)];
};
