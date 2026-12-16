import { describe, expect, it } from 'vitest';
import type { MetricDef, MetricSample } from '../metrics/derive.js';
import { type Baseline, computeBaselines } from './compute.js';

const HOUR = 3_600_000;
const BASE = Date.UTC(2026, 5, 23, 10, 0, 0); // Tuesday 10:00 UTC

const tempDef: MetricDef = {
  metric: 'weather.temp',
  streamKey: 'weather.temp',
  valueKind: 'scalar',
  extract: (v) => (v.kind === 'scalar' ? v.n : null),
  segment: 'hour',
  dataClass: 'high-cadence',
};

const sample = (value: number, hourOffset: number, i: number): MetricSample => ({
  metric: 'weather.temp',
  observedAt: BASE + hourOffset * HOUR,
  value,
  signalId: `s-${i}`,
});

describe('computeBaselines', () => {
  it('flags a segment with fewer than 7 observations provisional', () => {
    // 3 observations all in the same hour-of-day segment.
    const samples = [sample(20, 0, 0), sample(21, 24, 1), sample(22, 48, 2)];
    const out = computeBaselines(samples, [tempDef]);
    expect(out).toHaveLength(1);
    expect(out[0]?.n).toBe(3);
    expect(out[0]?.provisional).toBe(true);
  });

  it('does not flag provisional once there are 7+ in-segment observations', () => {
    // 7 observations, same hour-of-day (advance by whole days to keep the hour constant).
    const samples = Array.from({ length: 7 }, (_, i) => sample(20 + i, i * 24, i));
    const out = computeBaselines(samples, [tempDef]);
    expect(out[0]?.n).toBe(7);
    expect(out[0]?.provisional).toBe(false);
  });

  it('computes median, mad, p25, p75 for a segment', () => {
    const values = [10, 12, 14, 16, 18];
    const samples = values.map((v, i) => sample(v, i * 24, i));
    const [b] = computeBaselines(samples, [tempDef]);
    expect(b?.median).toBe(14);
    // abs devs from 14: [4,2,0,2,4] → median 2
    expect(b?.mad).toBe(2);
    expect(b?.p25).toBeCloseTo(12, 10);
    expect(b?.p75).toBeCloseTo(16, 10);
  });

  it('groups by (metric, segment) — different hours become separate baselines', () => {
    const samples = [sample(20, 0, 0), sample(30, 1, 1)]; // hour 10 vs hour 11
    const out = computeBaselines(samples, [tempDef]);
    expect(out).toHaveLength(2);
    const segments = out.map((b) => b.segment).sort();
    expect(segments).toEqual(['h10', 'h11']);
  });

  it('does not emit computed_at (purity — the store stamps the clock)', () => {
    const [b] = computeBaselines([sample(20, 0, 0)], [tempDef]);
    expect(b as Baseline).not.toHaveProperty('computed_at');
    expect(b as Baseline).not.toHaveProperty('computedAt');
  });

  it('is deterministic — identical input twice yields deep-equal output (rebuild identity)', () => {
    const samples = [sample(20, 0, 0), sample(21, 24, 1), sample(19, 48, 2)];
    expect(computeBaselines(samples, [tempDef])).toEqual(computeBaselines(samples, [tempDef]));
  });

  it('orders output deterministically regardless of input order', () => {
    const a = computeBaselines([sample(30, 1, 1), sample(20, 0, 0)], [tempDef]);
    const b = computeBaselines([sample(20, 0, 0), sample(30, 1, 1)], [tempDef]);
    expect(a).toEqual(b);
  });

  it('skips a sample whose metric has no matching def (compute.ts line-50 branch)', () => {
    // A sample for 'unknown.metric' has no declared segmentation, so it must be dropped — the
    // `strategy === undefined` guard. Only the weather.temp samples should produce baselines.
    const samples: MetricSample[] = [
      sample(20, 0, 0),
      { metric: 'unknown.metric', observedAt: BASE, value: 99, signalId: 's-x' },
    ];
    const out = computeBaselines(samples, [tempDef]);
    expect(out).toHaveLength(1);
    expect(out[0]?.metric).toBe('weather.temp');
  });

  it('exactly 6 observations is provisional; exactly 7 is not (ENG-02 boundary)', () => {
    const six = Array.from({ length: 6 }, (_, i) => sample(20 + i, i * 24, i));
    const seven = Array.from({ length: 7 }, (_, i) => sample(20 + i, i * 24, i));
    expect(computeBaselines(six, [tempDef])[0]?.provisional).toBe(true);
    expect(computeBaselines(seven, [tempDef])[0]?.provisional).toBe(false);
  });

  it('returns no baselines for an empty sample set', () => {
    expect(computeBaselines([], [tempDef])).toEqual([]);
  });
});
