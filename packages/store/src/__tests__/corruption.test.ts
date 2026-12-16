import { fixedClock } from '@widgethub/core';
import { describe, expect, it } from 'vitest';
import { insertSignals } from '../repo/insert.js';
import { rebuildDerived, rebuildDigest } from '../repo/rebuild.js';
import { isoAt, makeSignal, openStore } from './helpers.js';

const DAY = 86_400_000;
const BASE = Date.UTC(2026, 11, 15, 10, 0, 0);

const seed = (db: Awaited<ReturnType<typeof openStore>>): void => {
  insertSignals(
    db,
    Array.from({ length: 8 }, (_, i) =>
      makeSignal({
        streamKey: 'weather.temperature',
        value: { kind: 'scalar', n: 17 + (i % 5) },
        observedAt: isoAt(BASE + i * DAY),
        upstreamId: `c-${i}`,
      }),
    ),
  );
};

describe('corruption recovery (SIG-05 / §14.1 — recover by drop+rebuild, never patch)', () => {
  it('restores metric_sample to the correct digest after garbage is injected', async () => {
    const db = await openStore();
    seed(db);
    const good = rebuildDerived(db, fixedClock(BASE));

    // Corrupt the derived CACHE: inject a garbage metric_sample row and mutate a baseline.
    db.prepare(
      `INSERT INTO metric_sample (metric, observed_at, value, signal_id)
         VALUES ('weather.temp', 0, 9999, 'GARBAGE')`,
    ).run();
    db.prepare(`UPDATE baseline SET median = -1 WHERE metric = 'weather.temp'`).run();

    // The digest now differs — corruption is detectable.
    expect(rebuildDigest(db)).not.toBe(good);

    // Recovery is a drop+rebuild from the append-only signal truth — never a patch.
    const recovered = rebuildDerived(db, fixedClock(BASE + DAY));
    expect(recovered).toBe(good);
    db.close();
  });

  it('recovers when a derived table is dropped entirely', async () => {
    const db = await openStore();
    seed(db);
    const good = rebuildDerived(db, fixedClock(BASE));

    db.exec('DROP TABLE metric_sample');
    // rebuildDerived re-creates and repopulates both tables from signal.
    const recovered = rebuildDerived(db, fixedClock(BASE + DAY));
    expect(recovered).toBe(good);
    db.close();
  });
});
