import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { createDbPool } from '../db/pool.js';
import { createPostgresRepository } from '../db/repository.js';
import { newMatrixIdentifiers } from './identifiers.js';
import { createPostgresPushStore } from './push-store.js';
import { uid } from './safety-store-actors.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];

describe.skipIf(!MIGRATE_URL || !APP_URL)('the push store on live Postgres', () => {
  let owner: Pool;
  let app: Pool;
  const accountId = uid('acct_push');
  const deviceId = uid('dev_push');
  const pushkey = randomBytes(32).toString('base64url');

  beforeAll(async () => {
    owner = createDbPool(MIGRATE_URL ?? '');
    app = createDbPool(APP_URL ?? '');
    await runMigrations(owner);
    await createPostgresRepository(app).createAccount({
      id: accountId,
      email: `${accountId}@example.test`,
      displayName: 'Someone',
      emailVerifiedAt: null,
      wrappedDek: randomBytes(48),
    });
    await owner.query(
      `INSERT INTO devices (id, account_id, label, approval_status) VALUES ($1, $2, 'x', 'approved')`,
      [deviceId, accountId],
    );
  });
  afterAll(async () => {
    await owner.query('DELETE FROM accounts WHERE id = $1', [accountId]);
    await Promise.all([owner.end(), app.end()]);
  });

  it('names a target only while the messaging session lives, and counts a push once', async () => {
    const store = createPostgresPushStore(app);
    await store.save({
      pushkey,
      accountId,
      deviceId,
      endpoint: 'https://fcm.googleapis.com/fcm/send/x',
      quietStart: 0,
      quietEnd: 0,
      timeZone: 'UTC',
    });
    expect(await store.target(pushkey)).toBeNull();

    const { localpart, matrixDeviceId } = newMatrixIdentifiers();
    await owner.query(
      `INSERT INTO matrix_devices (device_id, account_id, localpart, matrix_device_id)
       VALUES ($1, $2, $3, $4)`,
      [deviceId, accountId, localpart, matrixDeviceId],
    );
    const target = await store.target(pushkey);
    expect(target).toMatchObject({ accountId, deviceId });
    if (target === null) return;

    await store.setRaised(accountId, '!r:localhost', true);
    expect(await store.raisedRooms(accountId)).toEqual(['!r:localhost']);
    const now = Date.now();
    const both = await Promise.all([
      store.claim(target, '!r:localhost', now),
      store.claim(target, '!r:localhost', now),
    ]);
    expect([...both].sort()).toEqual(['bundled', 'push']);
    expect(await store.claim(target, '!other:localhost', now)).toBe('not_raised');
  });
});
