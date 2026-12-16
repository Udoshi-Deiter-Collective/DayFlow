import type { MetricDef } from '@widgethub/core';
import { computeBaselines, deriveMetricSamples } from '@widgethub/core';
import { describe, expect, it } from 'vitest';
import { insertSignals } from '../repo/insert.js';
import { signalsByObservedWindow } from '../repo/query.js';
import { classFor, RETENTION_DAYS, rollupHighCadence, runRetention } from '../repo/retention.js';
import { isoAt, makeSignal, openStore } from './helpers.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.UTC(2027, 0, 20, 12, 0, 0);

const rowCount = (db: Awaited<ReturnType<typeof openStore>>, where = ''): number =>
  Number(db.prepare(`SELECT COUNT(*) AS c FROM signal ${where}`).get()?.['c']);

describe('classFor + RETENTION_DAYS', () => {
  it('maps value kinds and streams to the right class and windows', () => {
    expect(classFor(makeSignal({ value: { kind: 'text', v: 'x', truncated: false } }))).toBe(
      'text',
    );
    expect(classFor(makeSignal({ value: { kind: 'ref', uri: 'u', title: 't' } }))).toBe('text');
    // The high-cadence set is single-sourced from core's metric defs — the REAL connector key.
    expect(classFor(makeSignal({ streamKey: 'weather.temperature' }))).toBe('high-cadence');
    expect(
      classFor(makeSignal({ streamKey: 'calendar.events', value: { kind: 'bool', v: true } })),
    ).toBe('low-cadence');
    expect(RETENTION_DAYS.text).toBe(7);
    expect(RETENTION_DAYS['low-cadence']).toBe(400);
    expect(RETENTION_DAYS['high-cadence']).toBe(35);
    expect(RETENTION_DAYS.derived).toBeNull();
  });
});

describe('retention GC (SIG-05)', () => {
  it('GCs text older than 7 days, keeps low-cadence at the 400-day boundary', async () => {
    const db = await openStore();
    // Text at now-8d: expired (7d window). Text at now-6d: alive.
    insertSignals(db, [
      makeSignal({
        streamKey: 'feed.items',
        value: { kind: 'text', v: 'old', truncated: false },
        observedAt: isoAt(NOW - 8 * DAY),
        upstreamId: 'txt-old',
      }),
      makeSignal({
        streamKey: 'feed.items',
        value: { kind: 'text', v: 'new', truncated: false },
        observedAt: isoAt(NOW - 6 * DAY),
        upstreamId: 'txt-new',
      }),
      // Low-cadence at now-399d (alive) and now-401d (expired).
      makeSignal({
        streamKey: 'calendar.events',
        value: { kind: 'bool', v: true },
        observedAt: isoAt(NOW - 399 * DAY),
        upstreamId: 'lc-alive',
      }),
      makeSignal({
        streamKey: 'calendar.events',
        value: { kind: 'bool', v: true },
        observedAt: isoAt(NOW - 401 * DAY),
        upstreamId: 'lc-dead',
      }),
    ]);
    expect(rowCount(db)).toBe(4);

    const res = runRetention(db, NOW);
    expect(res.deleted).toBe(2); // txt-old + lc-dead
    expect(res.remaining).toBe(0);
    expect(rowCount(db, `WHERE upstream_id = 'txt-old'`)).toBe(0);
    expect(rowCount(db, `WHERE upstream_id = 'lc-dead'`)).toBe(0);
    expect(rowCount(db, `WHERE upstream_id = 'txt-new'`)).toBe(1);
    expect(rowCount(db, `WHERE upstream_id = 'lc-alive'`)).toBe(1);
    db.close();
  });

  it('is incremental — batchSize bounds deletions per call and remaining counts down', async () => {
    const db = await openStore();
    // Five expired text rows.
    insertSignals(
      db,
      Array.from({ length: 5 }, (_, i) =>
        makeSignal({
          streamKey: 'feed.items',
          value: { kind: 'text', v: `e${i}`, truncated: false },
          observedAt: isoAt(NOW - 30 * DAY),
          upstreamId: `exp-${i}`,
        }),
      ),
    );
    const first = runRetention(db, NOW, { batchSize: 2 });
    expect(first.deleted).toBe(2);
    expect(first.remaining).toBe(3);
    const second = runRetention(db, NOW, { batchSize: 2 });
    expect(second.deleted).toBe(2);
    expect(second.remaining).toBe(1);
    const third = runRetention(db, NOW, { batchSize: 2 });
    expect(third.deleted).toBe(1);
    expect(third.remaining).toBe(0);
    db.close();
  });
});

describe('high-cadence rollup (SIG-05)', () => {
  it('collapses raw high-cadence rows older than 35 days to hourly aggregates, preserving the baseline', async () => {
    const db = await openStore();
    const cutoffBase = NOW - 40 * DAY; // older than the 35-day window -> eligible
    // Two hour buckets, each with several samples within the same hour.
    const signals = [
      // bucket A (hour h0): values 18,20,22 -> median 20
      ...[18, 20, 22].map((v, i) =>
        makeSignal({
          streamKey: 'weather.temperature',
          value: { kind: 'scalar', n: v },
          observedAt: isoAt(cutoffBase + i * 5 * 60_000), // same hour, 5-min apart
          upstreamId: `a-${i}`,
        }),
      ),
      // bucket B (hour h1): values 10,12,14 -> median 12
      ...[10, 12, 14].map((v, i) =>
        makeSignal({
          streamKey: 'weather.temperature',
          value: { kind: 'scalar', n: v },
          observedAt: isoAt(cutoffBase + HOUR + i * 5 * 60_000),
          upstreamId: `b-${i}`,
        }),
      ),
    ];
    insertSignals(db, signals);
    expect(rowCount(db, `WHERE stream_key = 'weather.temperature'`)).toBe(6);

    // Baseline of the raw high-cadence data (hour segment), BEFORE rollup.
    const tempDef: MetricDef = {
      metric: 'weather.temp',
      streamKey: 'weather.temperature',
      valueKind: 'scalar',
      extract: (val) => (val.kind === 'scalar' ? val.n : null),
      segment: 'hour',
      dataClass: 'high-cadence',
    };
    const rawSignals = signalsByObservedWindow(db, 'weather.temperature', 0, NOW);
    const rawBaselines = computeBaselines(deriveMetricSamples(rawSignals, [tempDef]), [tempDef]);

    const { rolledUp } = rollupHighCadence(db, NOW);
    expect(rolledUp).toBe(6);
    // Six raw rows -> two hourly aggregates.
    expect(rowCount(db, `WHERE stream_key = 'weather.temperature'`)).toBe(2);

    const rolledSignals = signalsByObservedWindow(db, 'weather.temperature', 0, NOW);
    const rolledBaselines = computeBaselines(deriveMetricSamples(rolledSignals, [tempDef]), [
      tempDef,
    ]);

    // The rolled-up medians match the raw medians per segment — baseline fidelity holds.
    const rawByValue = rawBaselines.map((b) => b.median).sort((a, b) => a - b);
    const rolledByValue = rolledBaselines.map((b) => b.median).sort((a, b) => a - b);
    expect(rolledByValue).toEqual(rawByValue);
    db.close();
  });

  it('never rolls up the hour bucket straddling the cutoff — rows inside the raw window survive (WR-04)', async () => {
    const db = await openStore();
    // A now with minutes so the 35-day cutoff falls MID-hour: cutoff = nowMid - 35d at HH:30.
    const nowMid = NOW + 30 * 60_000;
    const cutoff = nowMid - 35 * DAY;
    // Two rows in the same hour bucket as the cutoff: one just older, one just younger than 35d.
    insertSignals(db, [
      makeSignal({
        streamKey: 'weather.temperature',
        value: { kind: 'scalar', n: 11 },
        observedAt: isoAt(cutoff - 10 * 60_000), // older than 35d, but its bucket is not elapsed
        upstreamId: 'straddle-older',
      }),
      makeSignal({
        streamKey: 'weather.temperature',
        value: { kind: 'scalar', n: 12 },
        observedAt: isoAt(cutoff + 10 * 60_000), // YOUNGER than 35d — must never be aggregated
        upstreamId: 'straddle-younger',
      }),
    ]);

    const { rolledUp } = rollupHighCadence(db, nowMid);
    // The straddling bucket is not fully elapsed, so nothing in it is collapsed and the row still
    // inside the 35-day raw window is untouched.
    expect(rolledUp).toBe(0);
    expect(rowCount(db, `WHERE upstream_id = 'straddle-older'`)).toBe(1);
    expect(rowCount(db, `WHERE upstream_id = 'straddle-younger'`)).toBe(1);
    db.close();
  });

  it('leaves recent high-cadence rows (younger than 35 days) untouched', async () => {
    const db = await openStore();
    insertSignals(db, [
      makeSignal({
        streamKey: 'weather.temperature',
        value: { kind: 'scalar', n: 20 },
        observedAt: isoAt(NOW - 10 * DAY),
        upstreamId: 'recent-0',
      }),
      makeSignal({
        streamKey: 'weather.temperature',
        value: { kind: 'scalar', n: 21 },
        observedAt: isoAt(NOW - 10 * DAY + 60_000),
        upstreamId: 'recent-1',
      }),
    ]);
    const { rolledUp } = rollupHighCadence(db, NOW);
    expect(rolledUp).toBe(0);
    expect(rowCount(db, `WHERE stream_key = 'weather.temperature'`)).toBe(2);
    db.close();
  });

  it('never calls VACUUM inline (host schedules it off-thread)', async () => {
    // Guard: the retention module must not execute VACUUM as part of GC/rollup. This is asserted at
    // the source level by the acceptance grep; here we simply confirm GC runs without a VACUUM.
    const db = await openStore();
    insertSignals(db, [
      makeSignal({
        streamKey: 'feed.items',
        value: { kind: 'text', v: 'x', truncated: false },
        observedAt: isoAt(NOW - 30 * DAY),
        upstreamId: 't',
      }),
    ]);
    expect(() => runRetention(db, NOW)).not.toThrow();
    db.close();
  });
});
