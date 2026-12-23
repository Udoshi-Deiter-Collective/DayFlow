import { expect, it } from 'vitest';
import { openNodeDb } from '../db.js';
import { migrate } from '../migrations/run.js';
import { insertAttachment, listAttachmentsUntil } from './attachments.js';
import { CONTENT_MIGRATIONS } from './migrations.js';
import { listPageRecords, upsertPageRecord } from './pages.js';
import {
  appendContentUpdate,
  listTaskRecords,
  readContentUpdates,
  upsertTaskRecord,
} from './repo.js';

it('creates the content schema and round-trips bytes', async () => {
  const db = openNodeDb();
  await expect(migrate(db, CONTENT_MIGRATIONS)).resolves.toBe(3);
  db.prepare('INSERT INTO content_update (scope, doc_id, seq, data) VALUES (?, ?, ?, ?)').run(
    'guest',
    'tasks',
    1,
    new Uint8Array([0, 255, 7]),
  );
  const row = db.prepare('SELECT data FROM content_update').get();
  expect(Array.from((row?.['data'] ?? []) as Uint8Array)).toEqual([0, 255, 7]);
  db.close();
});

it('is a no-op on a database that is already current', async () => {
  const db = openNodeDb();
  await migrate(db, CONTENT_MIGRATIONS);
  await expect(migrate(db, CONTENT_MIGRATIONS)).resolves.toBe(3);
  db.close();
});

it('adds the notebook to an existing tasks database without touching the tasks', async () => {
  const db = openNodeDb();
  await migrate(db, CONTENT_MIGRATIONS.slice(0, 1));
  appendContentUpdate(db, 'guest', 'tasks', new Uint8Array([1, 2]));
  upsertTaskRecord(db, 'guest', {
    id: 't1',
    dueDate: null,
    dueTime: null,
    doneAt: null,
    deletedAt: null,
    rank: 1,
    json: '{"id":"t1"}',
  });
  await expect(migrate(db, CONTENT_MIGRATIONS)).resolves.toBe(3);
  expect(listTaskRecords(db, 'guest')).toEqual(['{"id":"t1"}']);
  expect(readContentUpdates(db, 'guest', 'tasks').map((u) => [...u])).toEqual([[1, 2]]);
  db.close();
});

it('adds files to an existing notebook without touching the pages', async () => {
  const db = openNodeDb();
  await migrate(db, CONTENT_MIGRATIONS.slice(0, 2));
  upsertPageRecord(db, 'guest', { id: 'p1', deletedAt: null, title: 'A', tags: '', json: '{}' });
  await expect(migrate(db, CONTENT_MIGRATIONS)).resolves.toBe(3);
  expect(listPageRecords(db, 'guest')).toEqual(['{}']);
  insertAttachment(db, 'guest', { id: 'f1', name: 'a.png', type: 'image/png', size: 3 }, 10);
  expect(listAttachmentsUntil(db, 'guest', 9)).toEqual([]);
  expect(listAttachmentsUntil(db, 'guest', 10)).toHaveLength(1);
  db.close();
});
