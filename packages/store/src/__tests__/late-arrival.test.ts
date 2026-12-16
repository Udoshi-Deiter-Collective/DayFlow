import { fixedClock } from '@widgethub/core';
import { describe, expect, it } from 'vitest';
import { insertSignals } from '../repo/insert.js';
import { signalsSinceIngested } from '../repo/query.js';
import { rebuildDerived } from '../repo/rebuild.js';
import { isoAt, makeSignal, openStore } from './helpers.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// A Tuesday 10:00 UTC base so the hour-of-day segment is stable across the day-spaced samples.
const BASE = Date.UTC(2026, 11, 15, 10, 0, 0);

// Build a populated weather.temp stream: observations on the same hour-of-day across N days.
const baseStreamSignals = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    makeSignal({
      streamKey: 'weather.temperature',
      value: { kind: 'scalar', n: 20 + (i % 3) },
      observedAt: isoAt(BASE + i * DAY),
      ingestedAt: isoAt(BASE + i * DAY),
      upstreamId: `t-${i}`,
    }),
  );

// The late signal's observedAt is 48h in the past (lands on an existing same-hour segment), but its
// ingestedAt is "now" (much later). upstreamId kept identical across the two arrival scenarios so
// the two stores hold the same logical fact.
const LATE_OBSERVED = BASE + 2 * DAY; // an existing in-window true event time
const LATE_INGESTED_NOW = BASE + 10 * DAY; // learned 8 days later
const lateSignal = () =>
  makeSignal({
    streamKey: 'weather.temperature',
    value: { kind: 'scalar', n: 21 },
    observedAt: isoAt(LATE_OBSERVED),
    ingestedAt: isoAt(LATE_INGESTED_NOW),
    upstreamId: 'late-fact',
  });

describe('late arrival (SIG-03)', () => {
  it('a 48h-late signal lands on its observedAt segment — identical baseline to on-time arrival', async () => {
    // The two scenarios must hold the SAME logical facts (same signal ids) and differ ONLY in the
    // late fact's ingestedAt, so the digest comparison isolates observed_at windowing. The derived
    // tables carry signal_id, so reusing the exact same objects (not re-minted ULIDs) is required.
    const base = baseStreamSignals(6);
    const late = lateSignal(); // ingestedAt = NOW (learned 8 days after the fact)
    // On-time twin: identical id/value/observedAt, but ingestedAt == observedAt. ingestedAt does not
    // enter the derived tables, so this must produce an identical rebuild.
    const onTimeTwin = { ...late, ingestedAt: isoAt(LATE_OBSERVED) };

    const dbLate = await openStore();
    insertSignals(dbLate, base);
    insertSignals(dbLate, [late]);

    const dbOnTime = await openStore();
    insertSignals(dbOnTime, base);
    insertSignals(dbOnTime, [onTimeTwin]);

    // Baselines window on observed_at, so the two stores MUST yield the same derived digest: the
    // late arrival creates no phantom anomaly, it simply joins its true-time segment.
    const lateDigest = rebuildDerived(dbLate, fixedClock(LATE_INGESTED_NOW));
    const onTimeDigest = rebuildDerived(dbOnTime, fixedClock(LATE_INGESTED_NOW));
    expect(lateDigest).toBe(onTimeDigest);

    dbLate.close();
    dbOnTime.close();
  });

  it('the late signal surfaces as newly arrived via signalsSinceIngested (ingested_at)', async () => {
    const db = await openStore();
    insertSignals(db, baseStreamSignals(6));
    insertSignals(db, [lateSignal()]);

    // "New since I last looked just before it arrived" — the diff ribbon reads ingested_at.
    const since = LATE_INGESTED_NOW - HOUR;
    const fresh = signalsSinceIngested(db, since);
    expect(fresh.map((s) => s.provenance.upstreamId)).toContain('late-fact');
    // The older base-stream rows (ingested long ago) are NOT in the ribbon.
    expect(fresh.every((s) => new Date(s.ingestedAt).getTime() >= since)).toBe(true);

    db.close();
  });

  it('a forecast row (confidence < 1, future observedAt) lands in its own future segment, not the past', async () => {
    // A real measurement now and a forecast for 3 days ahead on the same stream.
    const db = await openStore();
    const measurement = makeSignal({
      streamKey: 'weather.temperature',
      value: { kind: 'scalar', n: 20 },
      observedAt: isoAt(BASE),
      ingestedAt: isoAt(BASE),
      confidence: 1,
      upstreamId: 'meas-0',
    });
    const forecast = makeSignal({
      streamKey: 'weather.temperature',
      value: { kind: 'scalar', n: 99 }, // a wild value that would scream "anomaly" if mis-segmented
      observedAt: isoAt(BASE + 3 * DAY + 3 * HOUR), // a DIFFERENT hour-of-day segment
      ingestedAt: isoAt(BASE),
      confidence: 0.4,
      upstreamId: 'fore-0',
    });
    insertSignals(db, [measurement, forecast]);
    rebuildDerived(db, fixedClock(BASE));

    // The measurement's segment must contain only the measurement (value 20), never the forecast's
    // out-of-segment value — the forecast is windowed by its own future observedAt, not treated as a
    // measurement contaminating the current segment.
    const measSeg = db
      .prepare(
        `SELECT b.median FROM baseline b WHERE b.metric = 'weather.temp' AND b.segment = (
            SELECT segment FROM baseline WHERE metric = 'weather.temp' ORDER BY segment LIMIT 1
         )`,
      )
      .all();
    // Both land in distinct hour-of-day segments (10:00 vs 13:00), so there are two baseline rows,
    // each with n=1, and neither median is a blend of 20 and 99.
    const baselines = db
      .prepare(
        `SELECT segment, median, n FROM baseline WHERE metric = 'weather.temp' ORDER BY segment`,
      )
      .all();
    expect(baselines).toHaveLength(2);
    for (const row of baselines) {
      expect(Number(row['n'])).toBe(1);
      expect([20, 99]).toContain(Number(row['median']));
    }
    expect(measSeg.length).toBeGreaterThan(0);
    db.close();
  });
});
