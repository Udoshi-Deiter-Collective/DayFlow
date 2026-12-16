import { fixedClock } from '@widgethub/core';
import { describe, expect, it } from 'vitest';
import { insertSignals } from '../repo/insert.js';
import { rebuildDerived, rebuildDigest } from '../repo/rebuild.js';
import { isoAt, makeSignal, openStore } from './helpers.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const BASE = Date.UTC(2026, 11, 15, 10, 0, 0);

// Populate weather.temp (scalar, hour segment) across several days so a baseline forms.
const seedTempStream = (db: Awaited<ReturnType<typeof openStore>>): void => {
  const signals = Array.from({ length: 10 }, (_, i) =>
    makeSignal({
      streamKey: 'weather.temperature',
      value: { kind: 'scalar', n: 18 + (i % 4) },
      observedAt: isoAt(BASE + i * DAY),
      upstreamId: `temp-${i}`,
    }),
  );
  insertSignals(db, signals);
};

describe('rebuild equivalence (SIG-01)', () => {
  it('produces an equal digest on two consecutive rebuilds of the same signal set', async () => {
    const db = await openStore();
    seedTempStream(db);
    const clock = fixedClock(BASE);

    const first = rebuildDerived(db, clock);
    const second = rebuildDerived(db, clock);
    expect(second).toBe(first);
    db.close();
  });

  it('produces an equal digest even when computed_at (wall clock) differs between rebuilds', async () => {
    const db = await openStore();
    seedTempStream(db);

    const first = rebuildDerived(db, fixedClock(BASE));
    // A later wall clock must NOT change the digest — computed_at is excluded from it.
    const second = rebuildDerived(db, fixedClock(BASE + 5 * DAY));
    expect(second).toBe(first);
    db.close();
  });

  it('rebuildDigest of the rebuilt tables matches the value rebuildDerived returned (D-04)', async () => {
    const db = await openStore();
    seedTempStream(db);
    const returned = rebuildDerived(db, fixedClock(BASE));
    const read = rebuildDigest(db);
    expect(read).toBe(returned);
    db.close();
  });

  it('recovers derived tables to the same digest after dropping them (drop+rebuild)', async () => {
    const db = await openStore();
    seedTempStream(db);
    const digest = rebuildDerived(db, fixedClock(BASE));

    // Simulate a lost cache: drop both derived tables entirely.
    db.exec('DROP TABLE IF EXISTS metric_sample');
    db.exec('DROP TABLE IF EXISTS baseline');

    const recovered = rebuildDerived(db, fixedClock(BASE + DAY));
    expect(recovered).toBe(digest);
    db.close();
  });

  it('is independent of signal insertion order', async () => {
    const dbA = await openStore();
    const dbB = await openStore();
    const signals = Array.from({ length: 8 }, (_, i) =>
      makeSignal({
        streamKey: 'weather.temperature',
        value: { kind: 'scalar', n: 15 + i },
        observedAt: isoAt(BASE + i * DAY),
        upstreamId: `o-${i}`,
      }),
    );
    insertSignals(dbA, signals);
    insertSignals(dbB, [...signals].reverse());

    expect(rebuildDerived(dbB, fixedClock(BASE))).toBe(rebuildDerived(dbA, fixedClock(BASE)));
    dbA.close();
    dbB.close();
  });
});
