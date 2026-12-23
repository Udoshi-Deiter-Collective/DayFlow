import { beforeEach, describe, expect, it } from 'vitest';
import { type Db, openNodeDb } from '../db.js';
import { migrate } from '../migrations/run.js';
import { CONTENT_MIGRATIONS } from './migrations.js';
import {
  adoptReminderClaims,
  appendContentUpdate,
  claimReminder,
  clearScopeContent,
  compactContentUpdates,
  listTaskRecords,
  pruneContentLog,
  readAppliedOp,
  readContentMeta,
  readContentUpdates,
  upsertTaskRecord,
  writeAppliedOp,
  writeContentMeta,
} from './repo.js';

let db: Db;
beforeEach(async () => {
  db = openNodeDb();
  await migrate(db, CONTENT_MIGRATIONS);
});
const bytes = (...n: number[]) => new Uint8Array(n);
const row = (id: string, over = {}) => ({
  id,
  dueDate: null,
  dueTime: null,
  doneAt: null,
  deletedAt: null,
  rank: 1,
  json: JSON.stringify({ id }),
  ...over,
});

describe('content updates', () => {
  it('appends in order per scope and document, and reports the row count', () => {
    expect(appendContentUpdate(db, 'guest', 'tasks', bytes(1))).toBe(1);
    expect(appendContentUpdate(db, 'guest', 'tasks', bytes(2))).toBe(2);
    expect(appendContentUpdate(db, 'acct', 'tasks', bytes(9))).toBe(1);
    expect(readContentUpdates(db, 'guest', 'tasks').map((u) => u[0])).toEqual([1, 2]);
  });

  it('compacts to one row and keeps appending after it', () => {
    appendContentUpdate(db, 'guest', 'tasks', bytes(1));
    appendContentUpdate(db, 'guest', 'tasks', bytes(2));
    compactContentUpdates(db, 'guest', 'tasks', bytes(3));
    expect(appendContentUpdate(db, 'guest', 'tasks', bytes(4))).toBe(2);
    expect(readContentUpdates(db, 'guest', 'tasks').map((u) => u[0])).toEqual([3, 4]);
  });
});

describe('task projection', () => {
  it('upserts, hides deleted rows, and orders by rank', () => {
    upsertTaskRecord(db, 'guest', row('b', { rank: 2 }));
    upsertTaskRecord(db, 'guest', row('a', { rank: 1 }));
    upsertTaskRecord(db, 'guest', row('gone', { deletedAt: 5 }));
    upsertTaskRecord(db, 'guest', row('b', { rank: 0 }));
    upsertTaskRecord(db, 'acct', row('other'));
    expect(listTaskRecords(db, 'guest').map((j) => JSON.parse(j).id)).toEqual(['b', 'a']);
  });

  it('clears only the named scope', () => {
    upsertTaskRecord(db, 'guest', row('a'));
    upsertTaskRecord(db, 'acct', row('b'));
    appendContentUpdate(db, 'guest', 'tasks', bytes(1));
    clearScopeContent(db, 'guest', 'tasks');
    expect(listTaskRecords(db, 'guest')).toEqual([]);
    expect(readContentUpdates(db, 'guest', 'tasks')).toEqual([]);
    expect(listTaskRecords(db, 'acct')).toHaveLength(1);
  });
});

describe('claims, operations and flags', () => {
  it('grants a reminder claim once and carries claims to an adopted scope', () => {
    expect(claimReminder(db, 'guest', 't', 10)).toBe(true);
    expect(claimReminder(db, 'guest', 't', 10)).toBe(false);
    expect(claimReminder(db, 'guest', 't', 11)).toBe(true);
    adoptReminderClaims(db, 'guest', 'acct');
    expect(claimReminder(db, 'acct', 't', 10)).toBe(false);
  });

  it('stores operation results and prunes only old rows', () => {
    writeAppliedOp(db, 'old', '{}', 100);
    writeAppliedOp(db, 'new', '{"a":1}', 900);
    claimReminder(db, 'guest', 't', 100);
    pruneContentLog(db, 500, 50);
    expect(readAppliedOp(db, 'old')).toBeNull();
    expect(readAppliedOp(db, 'new')).toBe('{"a":1}');
    expect(claimReminder(db, 'guest', 't', 100)).toBe(false);
  });

  it('reads and overwrites a scoped flag', () => {
    expect(readContentMeta(db, 'guest', 'k')).toBeNull();
    writeContentMeta(db, 'guest', 'k', '1');
    writeContentMeta(db, 'guest', 'k', '2');
    expect(readContentMeta(db, 'guest', 'k')).toBe('2');
    expect(readContentMeta(db, 'acct', 'k')).toBeNull();
  });
});
