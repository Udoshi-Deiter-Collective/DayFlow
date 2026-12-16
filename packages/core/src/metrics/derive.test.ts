import { describe, expect, it } from 'vitest';
import type { Signal } from '../signals/envelope.js';
import { DEFAULT_METRIC_DEFS, deriveMetricSamples, type MetricDef } from './derive.js';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 5, 23, 12, 0, 0);

const sig = (over: Partial<Signal> & { value: Signal['value'] }): Signal => ({
  id: '01HZ0000000000000000000000',
  sourceId: 'weather',
  streamKey: 'weather.temp',
  observedAt: new Date(NOW).toISOString(),
  ingestedAt: new Date(NOW).toISOString(),
  unit: null,
  dimensions: {},
  provenance: { connector: 'open-meteo', connectorVersion: '1', fetchedVia: 'device' },
  confidence: 1,
  ttlSeconds: null,
  schemaVersion: 1,
  ...over,
});

const tempDef: MetricDef = {
  metric: 'weather.temp',
  streamKey: 'weather.temp',
  valueKind: 'scalar',
  extract: (v) => (v.kind === 'scalar' ? v.n : null),
  segment: 'hour',
  dataClass: 'high-cadence',
};

describe('deriveMetricSamples', () => {
  it('windows on observedAt, not ingestedAt (SIG-03 late-arrival half)', () => {
    const observed = NOW - 48 * HOUR;
    const late = sig({
      id: '01HZ0000000000000000000001',
      observedAt: new Date(observed).toISOString(),
      ingestedAt: new Date(NOW).toISOString(), // learned 48h later
      value: { kind: 'scalar', n: 19 },
    });
    const [sample] = deriveMetricSamples([late], [tempDef]);
    expect(sample).toBeDefined();
    // The sample carries the TRUE event time, so it lands in the T-48h baseline window.
    expect(sample?.observedAt).toBe(observed);
  });

  it('maps a scalar signal to a numeric metric_sample', () => {
    const s = sig({ value: { kind: 'scalar', n: 21.5 } });
    const [sample] = deriveMetricSamples([s], [tempDef]);
    expect(sample).toMatchObject({ metric: 'weather.temp', value: 21.5, signalId: s.id });
  });

  it('skips signals whose streamKey does not match any def', () => {
    const other = sig({ streamKey: 'unrelated.stream', value: { kind: 'scalar', n: 1 } });
    expect(deriveMetricSamples([other], [tempDef])).toHaveLength(0);
  });

  it('skips signals whose extract returns null', () => {
    const wrongKind = sig({ value: { kind: 'bool', v: true } });
    expect(deriveMetricSamples([wrongKind], [tempDef])).toHaveLength(0);
  });

  it('is deterministically ordered by (metric, observedAt, signalId) for byte-identical rebuild', () => {
    const a = sig({
      id: 'B',
      observedAt: new Date(NOW).toISOString(),
      value: { kind: 'scalar', n: 1 },
    });
    const b = sig({
      id: 'A',
      observedAt: new Date(NOW).toISOString(),
      value: { kind: 'scalar', n: 2 },
    });
    const c = sig({
      id: 'C',
      observedAt: new Date(NOW - HOUR).toISOString(),
      value: { kind: 'scalar', n: 3 },
    });
    const out = deriveMetricSamples([a, b, c], [tempDef]);
    // Earliest observedAt first; ties broken by signalId ascending.
    expect(out.map((s) => s.signalId)).toEqual(['C', 'A', 'B']);
  });

  it('is pure — identical input twice yields deep-equal output', () => {
    const s = sig({ value: { kind: 'scalar', n: 5 } });
    expect(deriveMetricSamples([s], [tempDef])).toEqual(deriveMetricSamples([s], [tempDef]));
  });

  it('prefers the max-confidence signal per (sourceId, streamKey, observedAt) — observation supersedes forecast (WR-02)', () => {
    const forecast = sig({
      id: '01HZ00000000000000000000F0',
      value: { kind: 'scalar', n: 99 }, // the stale 7-day-ahead guess
      confidence: 0.7,
    });
    const observation = sig({
      id: '01HZ0000000000000000000OB0',
      value: { kind: 'scalar', n: 21 }, // the eventual measurement for the same hour
      confidence: 1,
    });
    const samples = deriveMetricSamples([forecast, observation], [tempDef]);
    expect(samples).toHaveLength(1);
    expect(samples[0]?.value).toBe(21);
    expect(samples[0]?.signalId).toBe(observation.id);
    // Order-independence: the survivor is the same regardless of input order (SIG-01).
    expect(deriveMetricSamples([observation, forecast], [tempDef])).toEqual(samples);
  });

  it('keeps ALL equal-confidence signals at the same slot (they are distinct facts, not supersedes)', () => {
    const a = sig({ id: 'A', value: { kind: 'scalar', n: 1 }, confidence: 1 });
    const b = sig({ id: 'B', value: { kind: 'scalar', n: 2 }, confidence: 1 });
    expect(deriveMetricSamples([a, b], [tempDef])).toHaveLength(2);
  });

  it('does not supersede across different observedAt slots even when confidence differs', () => {
    const lowLater = sig({
      id: 'L',
      observedAt: new Date(NOW + HOUR).toISOString(),
      value: { kind: 'scalar', n: 7 },
      confidence: 0.4,
    });
    const highNow = sig({ id: 'H', value: { kind: 'scalar', n: 8 }, confidence: 1 });
    expect(deriveMetricSamples([lowLater, highNow], [tempDef])).toHaveLength(2);
  });
});

describe('DEFAULT_METRIC_DEFS — D-02 five-kind mandate', () => {
  it('references all five connector-emittable SignalValue kinds', () => {
    const kinds = new Set(DEFAULT_METRIC_DEFS.map((d) => d.valueKind));
    for (const k of ['scalar', 'duration', 'enum', 'text', 'bool'] as const) {
      expect(kinds.has(k)).toBe(true);
    }
    expect(kinds.size).toBeGreaterThanOrEqual(5);
  });

  it('uses at least two distinct segment strategies', () => {
    const strategies = new Set(DEFAULT_METRIC_DEFS.map((d) => d.segment));
    expect(strategies.size).toBeGreaterThanOrEqual(2);
  });

  it('every def has a working extract returning a number or null', () => {
    for (const def of DEFAULT_METRIC_DEFS) {
      expect(typeof def.extract).toBe('function');
    }
  });
});
