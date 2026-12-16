import { describe, expect, it } from 'vitest';
import { insertSignals } from '../repo/insert.js';
import { rowToSignal, signalToRow } from '../serialize.js';
import { makeSignal, openStore } from './helpers.js';

const rowCount = (db: Awaited<ReturnType<typeof openStore>>): number =>
  Number(db.prepare('SELECT COUNT(*) AS c FROM signal').get()?.['c']);

describe('idempotent upsert (SIG-02)', () => {
  it('adds zero rows when re-inserting the same (source_id, stream_key, upstream_id)', async () => {
    const db = await openStore();
    const s = makeSignal({ upstreamId: 'u-1' });

    expect(insertSignals(db, [s])).toBe(1);
    expect(rowCount(db)).toBe(1);

    // Re-fetch the same provider window: a fresh Signal object, same idempotency tuple.
    const sAgain = makeSignal({ upstreamId: 'u-1' });
    expect(insertSignals(db, [sAgain])).toBe(0);
    expect(rowCount(db)).toBe(1);
    db.close();
  });

  it('inserts every signal whose upstream_id is null (excluded from the partial index)', async () => {
    const db = await openStore();
    // No upstreamId -> provenance.upstreamId absent -> upstream_id column NULL.
    const a = makeSignal();
    const b = makeSignal();
    expect(insertSignals(db, [a, b])).toBe(2);
    expect(rowCount(db)).toBe(2);
    db.close();
  });

  it('treats a different upstream_id as a distinct row', async () => {
    const db = await openStore();
    expect(
      insertSignals(db, [makeSignal({ upstreamId: 'u-1' }), makeSignal({ upstreamId: 'u-2' })]),
    ).toBe(2);
    expect(rowCount(db)).toBe(2);
    db.close();
  });

  it('round-trips every SignalValue kind through signalToRow/rowToSignal', async () => {
    const db = await openStore();
    const cases = [
      makeSignal({ value: { kind: 'scalar', n: 21.5 }, upstreamId: 'k-scalar' }),
      makeSignal({ value: { kind: 'duration', ms: 43200000 }, upstreamId: 'k-dur' }),
      makeSignal({ value: { kind: 'money', minor: 1299, currency: 'USD' }, upstreamId: 'k-money' }),
      makeSignal({ value: { kind: 'text', v: 'hello', truncated: true }, upstreamId: 'k-text' }),
      makeSignal({
        value: { kind: 'enum', v: 'rain', domain: ['sun', 'rain'] },
        upstreamId: 'k-enum',
      }),
      makeSignal({ value: { kind: 'bool', v: true }, upstreamId: 'k-bool' }),
      makeSignal({
        value: {
          kind: 'interval',
          startsAt: '2026-12-15T10:00:00.000Z',
          endsAt: '2026-12-15T11:00:00.000Z',
        },
        upstreamId: 'k-interval',
      }),
      makeSignal({ value: { kind: 'geo', lat: 40.7, lon: -74 }, upstreamId: 'k-geo' }),
      makeSignal({
        value: { kind: 'ref', uri: 'https://x', title: 'T' },
        upstreamId: 'k-ref',
      }),
    ];
    insertSignals(db, cases);
    const rows = db.prepare('SELECT * FROM signal ORDER BY upstream_id').all();
    const restored = rows.map(rowToSignal);
    for (const original of cases) {
      const match = restored.find(
        (r) => r.provenance.upstreamId === original.provenance.upstreamId,
      );
      expect(match?.value).toEqual(original.value);
    }
    db.close();
  });

  it('round-trips the FULL envelope — every field, including ttlSeconds, survives (WR-10, D-11)', async () => {
    const db = await openStore();
    const original = makeSignal({
      upstreamId: 'ttl-1',
      ttlSeconds: 86_400, // an explicit provider storage term — nulled before v2, now persisted
      unit: '°C',
      dimensions: { city: 'london' },
      confidence: 0.7,
    });
    insertSignals(db, [original]);
    const row = db.prepare(`SELECT * FROM signal WHERE upstream_id = 'ttl-1'`).get();
    expect(row).toBeDefined();
    if (row === undefined) return;
    // Object equality over the WHOLE Signal — this is the D-11 "full envelope fidelity" claim.
    expect(rowToSignal(row)).toEqual(original);
    db.close();
  });

  it('rejects non-integer money minor units', () => {
    expect(() =>
      signalToRow(makeSignal({ value: { kind: 'money', minor: 12.5, currency: 'USD' } })),
    ).toThrowError(/integer/);
  });
});
