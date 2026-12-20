import { describe, expect, it } from 'vitest';
import { isoAt, makeSignal, openStore } from '../__tests__/helpers.js';
import { type Db, openNodeDb } from '../db.js';
import { MIGRATIONS } from '../migrations/list.js';
import { migrate } from '../migrations/run.js';
import {
  appendBoardAction,
  appendInteractionEvent,
  BOARD_ACTION_OPS,
  type BoardActionEntry,
  type BoardActionOp,
  firstLaunchAt,
  publisherMix,
  readBoardActions,
  readInteractionEvents,
  readKv,
  topicVolume,
  writeKv,
} from './board.js';
import { insertSignals } from './insert.js';

const freshDb = async (): Promise<Db> => {
  const db = openNodeDb();
  await migrate(db, MIGRATIONS);
  return db;
};

const entry = (overrides: Partial<BoardActionEntry> = {}): BoardActionEntry => ({
  id: '01JF0000000000000000000001',
  createdAt: '2026-12-15T12:00:00.000Z',
  actor: 'user',
  reason: 'You pinned Weather',
  widgetId: 'weather',
  op: 'pin',
  before: { pinned: false },
  after: { pinned: true, slot: 0 },
  scope: 'guest',
  ...overrides,
});

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 15, 9, 0, 0);

describe('board action ledger', () => {
  it('reads entries newest-first, scoped, limited, with JSON before/after round-tripped', async () => {
    const db = await freshDb();
    appendBoardAction(db, entry({ id: 'A1', createdAt: '2026-12-15T10:00:00.000Z' }));
    appendBoardAction(
      db,
      entry({ id: 'A2', createdAt: '2026-12-15T11:00:00.000Z', op: 'mute', widgetId: 'news' }),
    );
    appendBoardAction(db, entry({ id: 'A3', createdAt: '2026-12-15T12:00:00.000Z' }));
    appendBoardAction(
      db,
      entry({ id: 'B1', createdAt: '2026-12-15T13:00:00.000Z', scope: 'acct-1' }),
    );

    const guest = readBoardActions(db, 'guest', 10);
    expect(guest.map((e) => e.id)).toEqual(['A3', 'A2', 'A1']);
    expect(guest[0]?.before).toEqual({ pinned: false });
    expect(guest[0]?.after).toEqual({ pinned: true, slot: 0 });
    expect(guest[1]?.op).toBe('mute');
    expect(guest[1]?.widgetId).toBe('news');
    expect(guest[0]).not.toHaveProperty('revertedByEntryId');

    expect(readBoardActions(db, 'guest', 2).map((e) => e.id)).toEqual(['A3', 'A2']);
    expect(readBoardActions(db, 'acct-1', 10).map((e) => e.id)).toEqual(['B1']);
    db.close();
  });

  it('ties on created_at break by id descending', async () => {
    const db = await freshDb();
    appendBoardAction(db, entry({ id: 'X1' }));
    appendBoardAction(db, entry({ id: 'X2' }));
    expect(readBoardActions(db, 'guest', 10).map((e) => e.id)).toEqual(['X2', 'X1']);
    db.close();
  });

  it('records a revert as a NEW row and leaves the original unchanged (append-only)', async () => {
    const db = await freshDb();
    const original = entry({ id: 'R1', createdAt: '2026-12-15T10:00:00.000Z' });
    appendBoardAction(db, original);
    appendBoardAction(
      db,
      entry({
        id: 'R2',
        createdAt: '2026-12-15T10:05:00.000Z',
        op: 'revert',
        reason: 'You undid the pin',
        before: original.after,
        after: original.before,
        revertedByEntryId: 'R1',
      }),
    );

    const [revert, first] = readBoardActions(db, 'guest', 10);
    expect(revert?.id).toBe('R2');
    expect(revert?.revertedByEntryId).toBe('R1');
    expect(first).toEqual(original);
    db.close();
  });

  it('records system reflows with their plain-language reason', async () => {
    const db = await freshDb();
    appendBoardAction(
      db,
      entry({ id: 'S1', actor: 'system', op: 'reflow', reason: 'Commute moved up: delays' }),
    );
    const [row] = readBoardActions(db, 'guest', 1);
    expect(row?.actor).toBe('system');
    expect(row?.reason).toBe('Commute moved up: delays');
    db.close();
  });

  it('rejects a reason longer than 140 characters', async () => {
    const db = await freshDb();
    expect(() => appendBoardAction(db, entry({ reason: 'x'.repeat(141) }))).toThrow(RangeError);
    expect(() => appendBoardAction(db, entry({ id: 'ok', reason: 'x'.repeat(140) }))).not.toThrow();
    db.close();
  });

  it('rejects an op outside BOARD_ACTION_OPS', async () => {
    const db = await freshDb();
    expect(() => appendBoardAction(db, entry({ op: 'delete' as BoardActionOp }))).toThrow(
      RangeError,
    );
    expect(readBoardActions(db, 'guest', 10)).toEqual([]);
    db.close();
  });

  it('covers every user action and the engine reflow in BOARD_ACTION_OPS', () => {
    for (const op of [
      'pin',
      'unpin',
      'mute',
      'unmute',
      'snooze',
      'unsnooze',
      'shelve',
      'unshelve',
      'private',
      'keep-still',
      'reflow',
      'revert',
    ]) {
      expect(BOARD_ACTION_OPS).toContain(op);
    }
  });
});

describe('interaction events', () => {
  it('returns scoped events at or after sinceMs in ascending at_ms order', async () => {
    const db = await freshDb();
    const base = { widgetId: 'weather', kind: 'open', dwellMs: 0, scope: 'guest' } as const;
    appendInteractionEvent(db, { ...base, id: 'I3', atMs: 3000, dwellMs: 1200 });
    appendInteractionEvent(db, { ...base, id: 'I1', atMs: 1000 });
    appendInteractionEvent(db, { ...base, id: 'I2', atMs: 2000 });
    appendInteractionEvent(db, { ...base, id: 'J1', atMs: 2500, scope: 'acct-1' });

    const events = readInteractionEvents(db, 'guest', 2000);
    expect(events.map((e) => e.id)).toEqual(['I2', 'I3']);
    expect(events[1]).toEqual({
      id: 'I3',
      widgetId: 'weather',
      kind: 'open',
      atMs: 3000,
      dwellMs: 1200,
      scope: 'guest',
    });
    db.close();
  });
});

describe('app_kv', () => {
  it('returns null when absent and upserts on write', async () => {
    const db = await freshDb();
    expect(readKv(db, 'guest', 'first-reflow-seen')).toBeNull();
    writeKv(db, 'guest', 'first-reflow-seen', '1', '2026-12-15T12:00:00.000Z');
    expect(readKv(db, 'guest', 'first-reflow-seen')).toBe('1');
    writeKv(db, 'guest', 'first-reflow-seen', '2', '2026-12-15T13:00:00.000Z');
    expect(readKv(db, 'guest', 'first-reflow-seen')).toBe('2');
    expect(readKv(db, 'acct-1', 'first-reflow-seen')).toBeNull();
    db.close();
  });
});

describe('topic volume and publisher mix', () => {
  const seed = (db: Db): void => {
    const story = (
      upstreamId: string,
      observedMs: number,
      ingestedMs: number,
      dims: Record<string, string>,
      streamKey = 'feed.story',
    ) =>
      makeSignal({
        upstreamId,
        streamKey,
        observedAt: isoAt(observedMs),
        ingestedAt: isoAt(ingestedMs),
        dimensions: dims,
      });
    insertSignals(db, [
      // world: 2 in hour 0, 1 in hour 1
      story('w1', T0 + 1_000, T0 + 2_000, { desk: 'world', publisher: 'Reuters' }),
      story('w2', T0 + 5_000, T0 + 9_000, { desk: 'world', publisher: 'AP' }),
      story('w3', T0 + HOUR + 1, T0 + HOUR + 5, { desk: 'world', publisher: 'Reuters' }),
      // tech: 1 in hour 0, 1 in hour 2
      story('t1', T0 + 10, T0 + 20, { desk: 'tech', publisher: 'Ars' }),
      story('t2', T0 + 2 * HOUR + 7, T0 + 2 * HOUR + 8, { desk: 'tech', publisher: 'Verge' }),
      // excluded: before `from`, other stream key, no desk
      story('old', T0 - HOUR, T0 - HOUR, { desk: 'world', publisher: 'BBC' }),
      story('wx', T0 + 1, T0 + 1, { desk: 'world', publisher: 'BBC' }, 'weather.temperature'),
      story('nodesk', T0 + 1, T0 + 1, { publisher: 'BBC' }),
    ]);
  };

  it('groups hourly per-desk story counts with the latest ingestion time', async () => {
    const db = await openStore();
    seed(db);
    const h0 = Math.floor(T0 / HOUR);
    expect(topicVolume(db, 'feed.story', T0)).toEqual([
      { desk: 'tech', hour: h0, n: 1, lastIngestedAt: T0 + 20 },
      { desk: 'tech', hour: h0 + 2, n: 1, lastIngestedAt: T0 + 2 * HOUR + 8 },
      { desk: 'world', hour: h0, n: 2, lastIngestedAt: T0 + 9_000 },
      { desk: 'world', hour: h0 + 1, n: 1, lastIngestedAt: T0 + HOUR + 5 },
    ]);
    db.close();
  });

  it('returns the per-desk publisher mix sorted by count desc then publisher', async () => {
    const db = await openStore();
    seed(db);
    expect(publisherMix(db, 'feed.story', 'world', T0)).toEqual([
      { publisher: 'Reuters', n: 2 },
      { publisher: 'AP', n: 1 },
    ]);
    expect(publisherMix(db, 'feed.story', 'tech', T0)).toEqual([
      { publisher: 'Ars', n: 1 },
      { publisher: 'Verge', n: 1 },
    ]);
    expect(publisherMix(db, 'feed.story', 'sport', T0)).toEqual([]);
    db.close();
  });
});

describe('firstLaunchAt', () => {
  it('returns null on an empty source table', async () => {
    const db = await freshDb();
    expect(firstLaunchAt(db)).toBeNull();
    db.close();
  });

  it('returns the earliest source.created_at', async () => {
    const db = await openStore();
    db.prepare(`INSERT INTO source (id, connector, created_at) VALUES ('later', 'test', ?)`).run(
      Date.UTC(2026, 11, 16),
    );
    db.prepare(`INSERT INTO source (id, connector, created_at) VALUES ('earlier', 'test', ?)`).run(
      Date.UTC(2026, 11, 1),
    );
    expect(firstLaunchAt(db)).toBe(Date.UTC(2026, 11, 1));
    db.close();
  });
});
