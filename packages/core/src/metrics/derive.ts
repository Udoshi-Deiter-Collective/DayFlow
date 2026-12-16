/**
 * signal[] → metric_sample[] derivation (D-01, SIG-01, SIG-03). Pure, zero-dep.
 *
 * A metric def declares which stream it reads, which SignalValue kind it expects, and a pure
 * `extract` that pulls a number out of the value (or returns null to skip). Derivation windows on
 * `observedAt` — the true event time — and NEVER on `ingestedAt`, so a 48-hour-late signal lands in
 * the window of when the fact was true rather than when we learned it (SIG-03). Output is sorted by
 * (metric, observedAt, signalId) so a drop-and-rebuild is byte-identical (SIG-01).
 */

import type { DataClass, Signal, SignalValue } from '../signals/envelope.js';
import { STREAM_KEYS } from '../signals/stream-keys.js';
import type { SegmentStrategy } from '../time/cycle-segments.js';

/** Declares how one metric is derived from a stream of signals. */
export interface MetricDef {
  /** Stable metric id, e.g. 'weather.temp'. */
  readonly metric: string;
  /** The signal stream this def reads. */
  readonly streamKey: string;
  /** The SignalValue kind this def's `extract` expects (documents the D-02 kind coverage). */
  readonly valueKind: SignalValue['kind'];
  /** Pure projection of a SignalValue to a number, or null to skip this signal. */
  readonly extract: (value: SignalValue) => number | null;
  /** Cycle-segment strategy baselines for this metric use. */
  readonly segment: SegmentStrategy;
  /** Retention class for the derived rows. */
  readonly dataClass: DataClass;
}

/** One derived observation: a metric's numeric value at a true event time. */
export interface MetricSample {
  readonly metric: string;
  /** Epoch-ms of `observedAt` — the true event time (SIG-03). */
  readonly observedAt: number;
  readonly value: number;
  readonly signalId: string;
}

/** Parse an ISO-8601 `observedAt` string to epoch-ms. */
const observedAtMs = (iso: string): number => new Date(iso).getTime();

/**
 * Forecast-supersede rule (WR-02): when several signals share the same (sourceId, streamKey,
 * observedAt) — e.g. a stored 7-day-ahead forecast (confidence 0.7) and the eventual observation
 * (confidence 1) for the same hour — only the max-confidence signal(s) for that slot contribute to
 * derivation. Equal-confidence signals at the same slot are ALL kept (they are distinct facts, e.g.
 * two feed items published the same second), so this only drops strictly-lower-confidence
 * duplicates of the same observation slot. Pure and deterministic: the survivor set depends only on
 * the input signal set, never on insertion order (SIG-01).
 */
// NUL-separated so field boundaries stay unambiguous regardless of field content.
const slotKey = (s: Signal): string => `${s.sourceId}\u0000${s.streamKey}\u0000${s.observedAt}`;

const maxConfidencePerSlot = (signals: readonly Signal[]): Signal[] => {
  const maxBySlot = new Map<string, number>();
  for (const s of signals) {
    const key = slotKey(s);
    const prev = maxBySlot.get(key);
    if (prev === undefined || s.confidence > prev) {
      maxBySlot.set(key, s.confidence);
    }
  }
  return signals.filter((s) => s.confidence === maxBySlot.get(slotKey(s)));
};

/**
 * Derive metric samples from signals using the given defs. Lower-confidence signals superseded at
 * their (sourceId, streamKey, observedAt) slot are dropped first (forecast vs observation, WR-02).
 * Each surviving signal is matched to every def whose `streamKey` equals the signal's; `extract`
 * projects the value to a number (null → skip). Output is sorted by (metric, observedAt, signalId)
 * for deterministic, byte-identical rebuild.
 */
export const deriveMetricSamples = (
  signals: readonly Signal[],
  defs: readonly MetricDef[],
): MetricSample[] => {
  const byStream = new Map<string, MetricDef[]>();
  for (const def of defs) {
    const list = byStream.get(def.streamKey) ?? [];
    list.push(def);
    byStream.set(def.streamKey, list);
  }

  const out: MetricSample[] = [];
  for (const signal of maxConfidencePerSlot(signals)) {
    const matching = byStream.get(signal.streamKey);
    if (!matching) {
      continue;
    }
    for (const def of matching) {
      const value = def.extract(signal.value);
      if (value === null || !Number.isFinite(value)) {
        continue;
      }
      out.push({
        metric: def.metric,
        observedAt: observedAtMs(signal.observedAt),
        value,
        signalId: signal.id,
      });
    }
  }

  out.sort(
    (a, b) =>
      a.metric.localeCompare(b.metric) ||
      a.observedAt - b.observedAt ||
      a.signalId.localeCompare(b.signalId),
  );
  return out;
};

/**
 * The default metric set for the four keyless connectors, deliberately broad per D-02: it declares
 * `valueKind` across all five connector-emittable kinds — scalar, duration, enum, text, bool — and
 * exercises at least two segment strategies (hour and dow), so Phase 3 forms and Phase 4 scoring
 * inherit realistic variety from day one. Exact numeric extraction per kind:
 *   - scalar   → the number itself (weather temperature)
 *   - enum     → a stable code index within the declared domain (weather code / moon phase name)
 *   - duration → the duration in milliseconds (daylight length from the solar connector)
 *   - text     → a numeric feature of the text (feed item title length) so the text kind IS a metric
 *   - bool     → 1 / 0 (holiday-today)
 */
export const DEFAULT_METRIC_DEFS: readonly MetricDef[] = [
  {
    // scalar: current temperature, compared against the same hour-of-day.
    metric: 'weather.temp',
    streamKey: STREAM_KEYS.weatherTemperature,
    valueKind: 'scalar',
    extract: (v) => (v.kind === 'scalar' ? v.n : null),
    segment: 'hour',
    dataClass: 'high-cadence',
  },
  {
    // enum: weather condition code, index within its own domain, compared by hour-of-day.
    metric: 'weather.code',
    streamKey: STREAM_KEYS.weatherCode,
    valueKind: 'enum',
    extract: (v) => (v.kind === 'enum' ? v.domain.indexOf(v.v) : null),
    segment: 'hour',
    dataClass: 'low-cadence',
  },
  {
    // duration: daylight length (ms) from the solar connector, compared by day-of-week.
    metric: 'solar.daylight',
    streamKey: STREAM_KEYS.skyDaylightSeconds,
    valueKind: 'duration',
    extract: (v) => (v.kind === 'duration' ? v.ms : null),
    segment: 'dow',
    dataClass: 'low-cadence',
  },
  {
    // enum: lunar phase name, index within its domain, compared by day-of-week.
    metric: 'lunar.phase',
    streamKey: STREAM_KEYS.skyMoonPhase,
    valueKind: 'enum',
    extract: (v) => (v.kind === 'enum' ? v.domain.indexOf(v.v) : null),
    segment: 'dow',
    dataClass: 'low-cadence',
  },
  {
    // text: feed item title length — the text kind represented as a numeric metric, by day-of-week.
    metric: 'feed.title-length',
    streamKey: STREAM_KEYS.feedItems,
    valueKind: 'text',
    extract: (v) => (v.kind === 'text' ? v.v.length : null),
    segment: 'dow',
    dataClass: 'text',
  },
  {
    // bool: holiday-today as 1/0, compared by day-of-week.
    metric: 'holiday.today',
    streamKey: STREAM_KEYS.calendarHoliday,
    valueKind: 'bool',
    extract: (v) => (v.kind === 'bool' ? (v.v ? 1 : 0) : null),
    segment: 'dow',
    dataClass: 'low-cadence',
  },
];

/**
 * Stream keys whose signals are stored as `high-cadence` (35-day raw window + hourly rollup,
 * SIG-05). Derived from `DEFAULT_METRIC_DEFS` so the retention classing can never drift from the
 * metric declarations again (WR-01): a def marked `high-cadence` IS the declaration that its stream
 * gets the rollup treatment. The store's `classFor` consumes this.
 */
export const HIGH_CADENCE_STREAM_KEYS: readonly string[] = DEFAULT_METRIC_DEFS.filter(
  (d) => d.dataClass === 'high-cadence',
).map((d) => d.streamKey);
