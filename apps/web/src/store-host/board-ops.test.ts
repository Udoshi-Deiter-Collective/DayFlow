// board-ops: the typed, payload-validated worker ops for the v4 board repo and the v3 tuning repo.
// db-worker.ts is excluded from vitest (it needs OPFS), so every op is driven here through
// handleBoardOp against a REAL migrated store (node:sqlite) — the same repo code the worker runs.

import type { TuningLedgerEntry, TuningProfile } from '@dayflow/core';
import type { BoardActionEntry, Db, StoredInteractionEvent } from '@dayflow/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { BOARD_OP_TYPES, handleBoardOp, isBoardOpType } from './board-ops.js';
import { openMigratedTestDb } from './node-db.test-support.js';

const entry = (over: Partial<Record<keyof BoardActionEntry, unknown>> = {}): unknown => ({
  id: 'b-1',
  createdAt: '2026-12-20T10:00:00.000Z',
  actor: 'user',
  reason: 'Pinned the weather card',
  widgetId: 'w-weather',
  op: 'pin',
  before: { pinned: false },
  after: { pinned: true },
  scope: 'guest',
  ...over,
});

const interaction = (
  over: Partial<Record<keyof StoredInteractionEvent, unknown>> = {},
): unknown => ({
  id: 'i-1',
  widgetId: 'w-weather',
  kind: 'expand',
  atMs: 1_000,
  dwellMs: 0,
  scope: 'guest',
  ...over,
});

const profile: TuningProfile = {
  schemaVersion: 1,
  profileId: 'profile-1',
  disclosureLevel: 'L1',
  activePreset: 'focus',
  salienceOffsets: { wD: -0.04, wH: 0.06, wA: 0.03, wV: 0, wF: 0, wN: -0.02, wQ: 0.02 },
  intake: {
    halfLifeHours: 48,
    diversityFloorPct: 30,
    indieBias: 60,
    dropCap: 10,
    calmHeadlines: true,
    scrollFriction: 'finite',
    intentionalGate: { enabled: false, gatedSourceIds: [], releaseCondition: 'manual_release' },
  },
  attention: {
    density: 'comfortable',
    bandwidth: 'brief_2m',
    horizonLens: 'baseline_30d',
    sensory: 'standard',
    interruptPreset: 'important',
    refreshMultiplier: 1,
    attentionBudgetMin: null,
    privacyCurtainActive: false,
    essentialOnlyActive: false,
    rapidKeyboardTriage: false,
  },
  chronotype: 'midday',
  schedule: [],
  aiAutonomy: 'off',
  lockedKnobs: ['bandwidth'],
  updatedAt: '2026-12-20T10:00:00.000Z',
};

const ledgerEntry: TuningLedgerEntry = {
  id: 't-1',
  createdAt: '2026-12-20T10:00:00.000Z',
  actor: 'user',
  reason: 'Switched to focus',
  diffs: [{ path: 'activePreset', before: 'orient', after: 'focus' }],
};

let db: Db;
beforeEach(async () => {
  db = await openMigratedTestDb();
});

describe('BOARD_OP_TYPES / isBoardOpType', () => {
  it('recognises every declared op and nothing else', () => {
    for (const t of BOARD_OP_TYPES) expect(isBoardOpType(t)).toBe(true);
    expect(isBoardOpType('source-exec')).toBe(false);
    expect(isBoardOpType('insert')).toBe(false);
    expect(isBoardOpType('drop-table')).toBe(false);
  });
});

describe('board ledger ops', () => {
  it('board-append then board-read returns the entry', () => {
    handleBoardOp(db, 'board-append', entry());
    const rows = handleBoardOp(db, 'board-read', { scope: 'guest', limit: 10 });
    expect(rows).toEqual([entry()]);
    expect(handleBoardOp(db, 'board-read', { scope: 'acct-2', limit: 10 })).toEqual([]);
  });

  it.each([
    ['a 141-char reason', { reason: 'x'.repeat(141) }],
    ['an unknown op', { op: 'explode' }],
    ['a missing widgetId', { widgetId: undefined }],
    ['an over-long widgetId', { widgetId: 'w'.repeat(129) }],
    ['an unknown actor', { actor: 'root' }],
    ['an empty scope', { scope: '' }],
    ['an oversized before state', { before: { blob: 'x'.repeat(9000) } }],
  ])('board-append rejects %s with a TypeError before any write', (_label, over) => {
    expect(() => handleBoardOp(db, 'board-append', entry(over))).toThrowError(
      new TypeError('invalid board-append payload'),
    );
    expect(handleBoardOp(db, 'board-read', { scope: 'guest', limit: 10 })).toEqual([]);
  });

  it('board-append rejects a non-object payload', () => {
    expect(() => handleBoardOp(db, 'board-append', null)).toThrowError(TypeError);
    expect(() => handleBoardOp(db, 'board-append', 'pin')).toThrowError(TypeError);
  });

  it('board-read clamps limit > 500 to 500 and rejects a non-positive or non-finite limit', () => {
    for (let i = 0; i < 502; i += 1) {
      handleBoardOp(db, 'board-append', entry({ id: 'b-' + String(i).padStart(4, '0') }));
    }
    const rows = handleBoardOp(db, 'board-read', { scope: 'guest', limit: 10_000 });
    expect(rows).toHaveLength(500);
    expect(() => handleBoardOp(db, 'board-read', { scope: 'guest', limit: 0 })).toThrowError(
      TypeError,
    );
    expect(() =>
      handleBoardOp(db, 'board-read', { scope: 'guest', limit: Number.NaN }),
    ).toThrowError(TypeError);
    expect(() => handleBoardOp(db, 'board-read', { limit: 10 })).toThrowError(TypeError);
  });
});

describe('interaction ops', () => {
  it('interaction-append then interaction-read round-trips (scoped, since)', () => {
    handleBoardOp(db, 'interaction-append', interaction());
    handleBoardOp(
      db,
      'interaction-append',
      interaction({ id: 'i-2', kind: 'dwell', atMs: 2_000, dwellMs: 1500 }),
    );
    expect(handleBoardOp(db, 'interaction-read', { scope: 'guest', sinceMs: 1_500 })).toEqual([
      interaction({ id: 'i-2', kind: 'dwell', atMs: 2_000, dwellMs: 1500 }),
    ]);
    expect(handleBoardOp(db, 'interaction-read', { scope: 'other', sinceMs: 0 })).toEqual([]);
  });

  it('interaction-append rejects a kind outside the core InteractionKind list', () => {
    expect(() =>
      handleBoardOp(db, 'interaction-append', interaction({ kind: 'like' })),
    ).toThrowError(TypeError);
    expect(() =>
      handleBoardOp(db, 'interaction-append', interaction({ atMs: Number.POSITIVE_INFINITY })),
    ).toThrowError(TypeError);
    expect(() =>
      handleBoardOp(db, 'interaction-append', interaction({ dwellMs: -1 })),
    ).toThrowError(TypeError);
  });

  it('interaction-read returns at most the newest 500 events, still ascending', () => {
    for (let i = 0; i < 503; i += 1) {
      handleBoardOp(db, 'interaction-append', interaction({ id: 'i-' + String(i), atMs: i }));
    }
    const rows = handleBoardOp(db, 'interaction-read', { scope: 'guest', sinceMs: 0 }) as {
      atMs: number;
    }[];
    expect(rows).toHaveLength(500);
    expect(rows[0]?.atMs).toBe(3);
    expect(rows[499]?.atMs).toBe(502);
  });
});

describe('kv ops', () => {
  it('kv-write then kv-read round-trips; absent keys read null', () => {
    expect(handleBoardOp(db, 'kv-read', { scope: 'guest', key: 'first-reflow' })).toBeNull();
    handleBoardOp(db, 'kv-write', {
      scope: 'guest',
      key: 'first-reflow',
      value: 'seen',
      updatedAtIso: '2026-12-20T10:00:00.000Z',
    });
    expect(handleBoardOp(db, 'kv-read', { scope: 'guest', key: 'first-reflow' })).toBe('seen');
  });

  it.each([
    ['upper-case', 'First'],
    ['a space', 'a b'],
    ['a quote', "a'b"],
    ['empty', ''],
    ['65 chars', 'k'.repeat(65)],
  ])('kv-read/kv-write refuse a key with %s', (_label, key) => {
    expect(() => handleBoardOp(db, 'kv-read', { scope: 'guest', key })).toThrowError(TypeError);
    expect(() =>
      handleBoardOp(db, 'kv-write', {
        scope: 'guest',
        key,
        value: 'v',
        updatedAtIso: '2026-12-20T10:00:00.000Z',
      }),
    ).toThrowError(TypeError);
  });

  it('kv-write refuses a value over 4096 chars', () => {
    expect(() =>
      handleBoardOp(db, 'kv-write', {
        scope: 'guest',
        key: 'k',
        value: 'v'.repeat(4097),
        updatedAtIso: '2026-12-20T10:00:00.000Z',
      }),
    ).toThrowError(TypeError);
  });
});

describe('aggregate ops', () => {
  it('topic-volume / publisher-mix accept only the feed.story stream and a finite fromMs', () => {
    expect(handleBoardOp(db, 'topic-volume', { streamKey: 'feed.story', fromMs: 0 })).toEqual([]);
    expect(
      handleBoardOp(db, 'publisher-mix', { streamKey: 'feed.story', desk: 'world', fromMs: 0 }),
    ).toEqual([]);
    expect(() =>
      handleBoardOp(db, 'topic-volume', { streamKey: 'weather.temperature', fromMs: 0 }),
    ).toThrowError(TypeError);
    expect(() =>
      handleBoardOp(db, 'topic-volume', { streamKey: 'feed.story', fromMs: Number.NaN }),
    ).toThrowError(TypeError);
    expect(() =>
      handleBoardOp(db, 'publisher-mix', { streamKey: 'feed.items', desk: 'world', fromMs: 0 }),
    ).toThrowError(TypeError);
    expect(() =>
      handleBoardOp(db, 'publisher-mix', { streamKey: 'feed.story', desk: '', fromMs: 0 }),
    ).toThrowError(TypeError);
  });

  it('first-launch returns null on an empty store', () => {
    expect(handleBoardOp(db, 'first-launch', undefined)).toBeNull();
  });
});

describe('tuning ops (v3 repo)', () => {
  it('tuning-write then tuning-read round-trips; unknown id reads null', () => {
    expect(handleBoardOp(db, 'tuning-read', { profileId: 'profile-1' })).toBeNull();
    handleBoardOp(db, 'tuning-write', profile);
    expect(handleBoardOp(db, 'tuning-read', { profileId: 'profile-1' })).toEqual(profile);
  });

  it('tuning-write rejects a malformed profile', () => {
    expect(() => handleBoardOp(db, 'tuning-write', { ...profile, schemaVersion: 2 })).toThrowError(
      TypeError,
    );
    expect(() =>
      handleBoardOp(db, 'tuning-write', { ...profile, activePreset: 'chaos' }),
    ).toThrowError(TypeError);
    expect(() =>
      handleBoardOp(db, 'tuning-write', {
        ...profile,
        salienceOffsets: { ...profile.salienceOffsets, wD: Number.NaN },
      }),
    ).toThrowError(TypeError);
    expect(() =>
      handleBoardOp(db, 'tuning-write', { ...profile, lockedKnobs: ['salienceOffsets', 7] }),
    ).toThrowError(TypeError);
  });

  it('tuning-ledger-append then tuning-ledger-read round-trips; limit is clamped', () => {
    handleBoardOp(db, 'tuning-ledger-append', ledgerEntry);
    expect(handleBoardOp(db, 'tuning-ledger-read', { limit: 9_999 })).toEqual([ledgerEntry]);
    expect(() =>
      handleBoardOp(db, 'tuning-ledger-append', { ...ledgerEntry, actor: 'mallory' }),
    ).toThrowError(TypeError);
    expect(() =>
      handleBoardOp(db, 'tuning-ledger-append', { ...ledgerEntry, reason: 'r'.repeat(141) }),
    ).toThrowError(TypeError);
    expect(() =>
      handleBoardOp(db, 'tuning-ledger-append', { ...ledgerEntry, diffs: [{ before: 1 }] }),
    ).toThrowError(TypeError);
  });

  it('mute-upsert then mutes-active round-trips and honours expiry', () => {
    handleBoardOp(db, 'mute-upsert', {
      topic: 'fintech',
      scope: 'guest',
      createdAt: '2026-12-20T10:00:00.000Z',
      expiresAt: null,
    });
    handleBoardOp(db, 'mute-upsert', {
      topic: 'culture',
      scope: 'guest',
      createdAt: '2026-12-20T10:00:00.000Z',
      expiresAt: '2026-12-20T11:00:00.000Z',
    });
    const active = handleBoardOp(db, 'mutes-active', { nowIso: '2026-12-20T12:00:00.000Z' });
    expect(active).toEqual([
      { topic: 'fintech', scope: 'guest', createdAt: '2026-12-20T10:00:00.000Z', expiresAt: null },
    ]);
    expect(() =>
      handleBoardOp(db, 'mute-upsert', {
        topic: 'fintech',
        scope: 'guest',
        createdAt: '2026-12-20T10:00:00.000Z',
        expiresAt: 42,
      }),
    ).toThrowError(TypeError);
    expect(() => handleBoardOp(db, 'mutes-active', {})).toThrowError(TypeError);
  });
});
