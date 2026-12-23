import { expect, it } from 'vitest';
import { openNodeDb } from '../db.js';
import { migrate } from '../migrations/run.js';
import { CONTENT_MIGRATIONS } from './migrations.js';

it('creates the content schema and round-trips bytes', async () => {
  const db = openNodeDb();
  await expect(migrate(db, CONTENT_MIGRATIONS)).resolves.toBe(1);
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
  await expect(migrate(db, CONTENT_MIGRATIONS)).resolves.toBe(1);
  db.close();
});
