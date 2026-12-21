import type { TuningLedgerEntry } from '@dayflow/core';
import type { BoardActionEntry } from '@dayflow/store';
import { describe, expect, it } from 'vitest';
import { HISTORY_MAX_ROWS, maskNames, mergeHistory } from './historyModel';

const tuning = (
  id: string,
  createdAt: string,
  reason: string,
  extra: Partial<TuningLedgerEntry> = {},
): TuningLedgerEntry => ({
  id,
  createdAt,
  actor: 'user',
  reason,
  diffs: [{ path: 'attention.bandwidth', before: 'brief_2m', after: 'deep_10m' }],
  ...extra,
});

const board = (
  id: string,
  createdAt: string,
  op: BoardActionEntry['op'],
  reason: string,
  extra: Partial<BoardActionEntry> = {},
): BoardActionEntry => ({
  id,
  createdAt,
  actor: 'user',
  reason,
  widgetId: 'space',
  op,
  before: { pinned: false },
  after: { pinned: true },
  scope: 'guest',
  ...extra,
});

const NAMES: Record<string, string> = { space: 'Space & science', world: 'World news' };
const names = (id: string): string => NAMES[id] ?? id;

const LAYOUT_A = { order: ['space', 'world'], tiers: { space: 'hero', world: 'primary' } };
const LAYOUT_B = { order: ['world', 'space'], tiers: { world: 'hero', space: 'primary' } };

describe('mergeHistory', () => {
  it('merges two tuning and three board rows newest first', () => {
    const rows = mergeHistory(
      [
        tuning('t2', '2026-12-21T10:04:00.000Z', 'Reading depth: 10 minutes'),
        tuning('t1', '2026-12-21T10:01:00.000Z', 'Switched preset to Focus'),
      ],
      [
        board('b3', '2026-12-21T10:05:00.000Z', 'pin', 'Pinned Space & science'),
        board('b2', '2026-12-21T10:03:00.000Z', 'shelve', 'Shelved World news', {
          widgetId: 'world',
          before: { shelved: false },
          after: { shelved: true },
        }),
        board('b1', '2026-12-21T10:02:00.000Z', 'reflow', 'Moved up 2 places', {
          actor: 'system',
          before: LAYOUT_A,
          after: LAYOUT_B,
        }),
      ],
      names,
    );
    expect(rows.map((r) => r.id)).toEqual(['b3', 't2', 'b2', 'b1', 't1']);
    expect(rows.map((r) => r.source)).toEqual(['board', 'tuning', 'board', 'layout', 'tuning']);
    expect(rows[0]).toMatchObject({
      text: 'Pinned Space & science',
      undone: false,
      undo: { kind: 'board-revert', entryId: 'b3' },
    });
    expect(rows[1]?.undo).toEqual({ kind: 'tuning-rollback', entryId: 't2' });
    expect(rows[3]).toMatchObject({
      text: 'The board moved Space & science',
      detail: 'Moved up 2 places',
      undo: { kind: 'layout-restore', order: LAYOUT_A.order, tiers: LAYOUT_A.tiers },
    });
    expect(rows[3]?.at).toBe(Date.parse('2026-12-21T10:02:00.000Z'));
  });

  it('marks rows a later revert points at as undone, with no undo', () => {
    const rows = mergeHistory(
      [
        tuning('t2', '2026-12-21T10:04:00.000Z', 'Undid: Time lens: last three months', {
          revertedByEntryId: 't1',
        }),
        tuning('t1', '2026-12-21T10:01:00.000Z', 'Time lens: last three months'),
      ],
      [
        board('b2', '2026-12-21T10:03:00.000Z', 'revert', 'Undid: Pinned Space & science', {
          revertedByEntryId: 'b1',
          before: { pinned: true },
          after: { pinned: false },
        }),
        board('b1', '2026-12-21T10:02:00.000Z', 'pin', 'Pinned Space & science'),
      ],
      names,
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get('t1')).toMatchObject({
      text: 'Time lens: last three months (undone)',
      undone: true,
      undo: null,
    });
    expect(byId.get('b1')).toMatchObject({
      text: 'Pinned Space & science (undone)',
      undone: true,
      undo: null,
    });
    // An undo is itself never undone from the history: the user makes the change again instead.
    expect(byId.get('t2')?.undo).toBeNull();
    expect(byId.get('b2')).toMatchObject({ undo: null, text: 'Undid: Pinned Space & science' });
  });

  it('offers layout undo only on the newest reflow, and a matching restore marks it undone', () => {
    const older = board('r1', '2026-12-21T09:00:00.000Z', 'reflow', 'Moved', {
      actor: 'system',
      before: LAYOUT_B,
      after: LAYOUT_A,
    });
    const newest = board('r2', '2026-12-21T10:00:00.000Z', 'reflow', 'Moved', {
      actor: 'system',
      widgetId: 'world',
      before: LAYOUT_A,
      after: LAYOUT_B,
    });
    const rows = mergeHistory([], [newest, older], names);
    expect(rows[0]).toMatchObject({ id: 'r2', text: 'The board moved World news' });
    expect(rows[0]?.undo?.kind).toBe('layout-restore');
    expect(rows[1]?.undo).toBeNull();

    const restore = board('x1', '2026-12-21T10:01:00.000Z', 'restore-layout', 'Layout restored', {
      before: LAYOUT_B,
      after: LAYOUT_A,
    });
    const after = mergeHistory([], [restore, newest, older], names);
    expect(after.map((r) => r.id)).toEqual(['x1', 'r2', 'r1']);
    expect(after[0]).toMatchObject({ source: 'layout', undo: null, text: 'Layout restored' });
    expect(after[1]).toMatchObject({ undone: true, undo: null });
    expect(after[1]?.text).toBe('The board moved World news (undone)');
  });

  it('ignores a malformed reflow layout and non-revertible board ops', () => {
    const rows = mergeHistory(
      [],
      [
        board('r1', '2026-12-21T10:00:00.000Z', 'reflow', 'Moved', {
          actor: 'system',
          before: { order: [1, 2], tiers: {} },
        }),
        board('r0', '2026-12-21T09:59:00.000Z', 'reflow', 'Moved', {
          actor: 'system',
          before: { order: ['space'], tiers: { space: 'giant' } },
        }),
        board('k1', '2026-12-21T09:00:00.000Z', 'keep-still', 'Keep my layout still'),
        board('n1', '2026-12-21T08:00:00.000Z', 'reflow', 'Moved', {
          actor: 'system',
          before: null,
        }),
      ],
      names,
    );
    expect(rows.every((r) => r.undo === null)).toBe(true);
    expect(rows.find((r) => r.id === 'k1')?.text).toBe('Keep my layout still');
  });

  it('puts unreadable timestamps last, breaks ties by id and caps the list', () => {
    const rows = mergeHistory(
      [tuning('t-bad', 'not a date', 'Mystery')],
      [
        board('b-a', '2026-12-21T10:00:00.000Z', 'pin', 'Pinned A'),
        board('b-b', '2026-12-21T10:00:00.000Z', 'pin', 'Pinned B'),
        board('b-bad', 'garbage', 'pin', 'Pinned C'),
      ],
      names,
    );
    expect(rows.map((r) => r.id)).toEqual(['b-b', 'b-a', 't-bad', 'b-bad']);
    expect(rows[2]?.at).toBeNull();

    const many = Array.from({ length: 150 }, (_, i) =>
      tuning(
        `t${String(i).padStart(3, '0')}`,
        new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
        'x',
      ),
    );
    const boards = Array.from({ length: 150 }, (_, i) =>
      board(
        `b${String(i).padStart(3, '0')}`,
        new Date(Date.UTC(2026, 0, 2, 0, i)).toISOString(),
        'pin',
        'y',
      ),
    );
    const capped = mergeHistory(many, boards, names);
    expect(capped).toHaveLength(HISTORY_MAX_ROWS);
    expect(capped[0]?.id).toBe('b149');
  });

  it('runs every text through the redactor (Privacy Curtain)', () => {
    const rows = mergeHistory(
      [tuning('t1', '2026-12-21T10:01:00.000Z', 'Closed the World news source')],
      [
        board('b1', '2026-12-21T10:02:00.000Z', 'pin', 'Pinned Space & science'),
        board('r1', '2026-12-21T10:00:00.000Z', 'reflow', 'Moved up because World news calmed', {
          actor: 'system',
          before: LAYOUT_A,
        }),
      ],
      () => '••••',
      (text) => maskNames(text, Object.values(NAMES), '••••'),
    );
    const joined = rows.map((r) => `${r.text} ${r.detail ?? ''}`).join(' | ');
    expect(joined).not.toContain('World news');
    expect(joined).not.toContain('Space & science');
    expect(rows.find((r) => r.id === 'r1')?.text).toBe('The board moved ••••');
  });
});

describe('maskNames', () => {
  it('replaces every occurrence of every name, longest first', () => {
    expect(maskNames('World news and World', ['World', 'World news'], '•')).toBe('• and •');
  });

  it('leaves text alone with no names and skips empty names', () => {
    expect(maskNames('Pinned it', [], '•')).toBe('Pinned it');
    expect(maskNames('Pinned it', [''], '•')).toBe('Pinned it');
  });
});
