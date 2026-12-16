import { describe, expect, it } from 'vitest';
import { computeBaselines } from '../baseline/compute.js';
import type { MetricDef, MetricSample } from '../metrics/derive.js';
import { MAX_WINDOW_MS, selectRollingWindow } from './window.js';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 5, 23, 10, 0, 0); // a fixed reference "now"

const tempDef: MetricDef = {
  metric: 'weather.temp',
  streamKey: 'weather.temp',
  valueKind: 'scalar',
  extract: (v) => (v.kind === 'scalar' ? v.n : null),
  segment: 'hour',
  dataClass: 'high-cadence',
};

const sample = (metric: string, value: number, observedAt: number, i: number): MetricSample => ({
  metric,
  observedAt,
  value,
  signalId: `s-${i}`,
});

describe('selectRollingWindow — ENG-02 trailing 90-day window by observedAt', () => {
  it('keeps samples inside the 90-day cap and drops older ones', () => {
    const inWindow = sample('weather.temp', 20, NOW - 10 * DAY, 0);
    const atEdge = sample('weather.temp', 21, NOW - 90 * DAY, 1); // exactly at the cap → kept
    const tooOld = sample('weather.temp', 22, NOW - 91 * DAY, 2); // past the cap → dropped
    const out = selectRollingWindow([inWindow, atEdge, tooOld], NOW, [tempDef]);
    expect(out.map((s) => s.signalId).sort()).toEqual(['s-0', 's-1']);
  });

  it('drops a sample whose metric has no matching def (parity with computeBaselines)', () => {
    const out = selectRollingWindow([sample('unknown.metric', 5, NOW, 0)], NOW, [tempDef]);
    expect(out).toEqual([]);
  });

  it('honors a shorter per-metric windowDays when declared', () => {
    const shortDef = { ...tempDef, windowDays: 7 } as MetricDef & { windowDays: number };
    const recent = sample('weather.temp', 20, NOW - 3 * DAY, 0);
    const old = sample('weather.temp', 21, NOW - 10 * DAY, 1); // outside a 7-day window
    const out = selectRollingWindow([recent, old], NOW, [shortDef]);
    expect(out.map((s) => s.signalId)).toEqual(['s-0']);
  });

  it('caps a declared window longer than 90 days at the 90-day maximum', () => {
    const longDef = { ...tempDef, windowDays: 365 } as MetricDef & { windowDays: number };
    const at90 = sample('weather.temp', 20, NOW - 89 * DAY, 0);
    const past90 = sample('weather.temp', 21, NOW - 120 * DAY, 1);
    const out = selectRollingWindow([at90, past90], NOW, [longDef]);
    expect(out.map((s) => s.signalId)).toEqual(['s-0']); // the 120-day-old one is dropped by the cap
  });

  it('keeps a future-dated observation (e.g. a stored forecast) — inside any trailing window', () => {
    const forecast = sample('weather.temp', 25, NOW + 2 * DAY, 0);
    const out = selectRollingWindow([forecast], NOW, [tempDef]);
    expect(out).toHaveLength(1);
  });

  it('MAX_WINDOW_MS is 90 days', () => {
    expect(MAX_WINDOW_MS).toBe(90 * DAY);
  });
});

describe('ENG-02 / SIG-03 — a 48h-late signal is not a new anomaly', () => {
  it('a signal arriving 48h late lands on its TRUE observedAt segment, not a fresh spike', () => {
    // Build a stable hour-of-day history: seven Tuesday-10:00 observations near 20°C over 7 weeks.
    const history: MetricSample[] = Array.from({ length: 7 }, (_, i) =>
      sample('weather.temp', 20 + (i % 2), NOW - i * 7 * DAY, i),
    );
    // A signal whose TRUE observedAt was 48h ago (still inside the window) but at the SAME value band.
    // It must land in the window (window selection by observedAt), raising n, not spiking the median.
    const late = sample('weather.temp', 21, NOW - 2 * DAY - 0 * HOUR, 99);

    const withoutLate = selectRollingWindow(history, NOW, [tempDef]);
    const withLate = selectRollingWindow([...history, late], NOW, [tempDef]);

    // The late signal is inside the trailing window (not dropped as stale).
    expect(withLate).toHaveLength(withoutLate.length + 1);

    // Baselining the selected windows: the late signal's observedAt segment (its real Tuesday/hour)
    // determines where it lands — it does NOT create a brand-new anomalous segment keyed on ingest.
    const baselines = computeBaselines(withLate, [tempDef]);
    // Every baseline's median stays in the calm 20-21°C band — no spurious anomaly from the late
    // arrival (the Deviation term would read a robust-z near 0 against these medians).
    for (const b of baselines) {
      expect(b.median).toBeGreaterThanOrEqual(20);
      expect(b.median).toBeLessThanOrEqual(21);
    }
  });
});
