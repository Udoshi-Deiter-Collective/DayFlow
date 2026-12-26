/** Migration 017 on a real Postgres: nothing here is real data. */

import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { createDbPool, withAccountTx } from '../db/pool.js';
import { createPostgresRepository } from '../db/repository.js';
import { newMatrixIdentifiers } from './identifiers.js';
import { createPostgresLifecycleStore } from './lifecycle-store.js';
import { createPostgresReportStore } from './report-store.js';
import { uid } from './safety-store-actors.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];

describe.skipIf(!MIGRATE_URL || !APP_URL)('messenger lifecycle on live Postgres', () => {
  let owner: Pool;
  let app: Pool;
  const accounts: string[] = [];

  const count = async (table: string): Promise<number> =>
    Number((await owner.query(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0]?.n);

  const person = async (name: string) => {
    const accountId = uid('acct_life');
    const { localpart } = newMatrixIdentifiers();
    accounts.push(accountId);
    await createPostgresRepository(app).createAccount({
      id: accountId,
      email: `${accountId}@example.test`,
      displayName: 'Someone',
      emailVerifiedAt: null,
      wrappedDek: randomBytes(48),
    });
    await withAccountTx(app, accountId, (client) =>
      client.query('SELECT messenger_set_profile($1, $2, $3)', ['18+', name, localpart]),
    );
    return { accountId, localpart };
  };

  const clean = async (): Promise<void> => {
    await owner.query('DELETE FROM accounts WHERE id = ANY($1)', [accounts.splice(0)]);
    for (const table of ['messenger_reports', 'messenger_erasures', 'matrix_revocations']) {
      await owner.query(`DELETE FROM ${table}`);
    }
    await owner.query('DELETE FROM messenger_room_jobs');
  };

  beforeAll(async () => {
    owner = createDbPool(MIGRATE_URL ?? '');
    app = createDbPool(APP_URL ?? '');
    await runMigrations(owner);
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await Promise.all([owner.end(), app.end()]);
  });

  it('queues an erasure when an account is purged, by an admin too', async () => {
    const gone = await person('Gone');
    const stays = await person('Stays');
    await owner.query(`SELECT admin_manage_deletion($1, 'purge', NULL)`, [gone.accountId]);

    const store = createPostgresLifecycleStore(app);
    const claimed = await store.claimErasures(10, 60_000);
    expect(claimed).toEqual([{ localpart: gone.localpart, version: '1', attempts: 1 }]);
    expect(await store.claimErasures(10, 60_000)).toEqual([]);
    const left = await owner.query('SELECT account_id FROM messaging_profiles');
    expect(left.rows).toEqual([{ account_id: stays.accountId }]);

    // Work that would act as the erased account goes with it; other people's stays.
    await owner.query(`SELECT messenger_enqueue_revocation($1, $2)`, [gone.localpart, 'd1']);
    await owner.query(`SELECT messenger_enqueue_revocation($1, $2)`, [stays.localpart, 'd2']);
    await store.completeErasure(gone.localpart, '1');
    expect(await count('messenger_erasures')).toBe(0);
    expect(await count('matrix_revocations')).toBe(1);
  });

  it('tries an erasure again, and only its own version', async () => {
    const gone = await person('Gone');
    await owner.query('DELETE FROM accounts WHERE id = $1', [gone.accountId]);
    const store = createPostgresLifecycleStore(app);
    await store.claimErasures(1, 60_000);
    await store.completeErasure(gone.localpart, '99');
    await store.rescheduleErasure(gone.localpart, '1', 0);
    expect(await store.claimErasures(1, 60_000)).toMatchObject([{ attempts: 2 }]);
  });

  it('exports one person, and nobody else', async () => {
    const ann = await person('Ann');
    const bob = await person('Bob');
    await createPostgresReportStore(app, { reportsPerDay: 5 }).submit(ann.accountId, {
      id: uid('rep'),
      reportedLocalpart: bob.localpart,
      category: 'spam',
      messageCount: 1,
      ciphertext: Buffer.from('sealed'),
    });
    const store = createPostgresLifecycleStore(app);

    const annsData = await store.exportData(ann.accountId);
    expect(annsData.matrixName).toBe(ann.localpart);
    expect(annsData.profile).toMatchObject({ displayName: 'Ann', ageBand: '18+' });
    expect(annsData.ageBandChanges).toHaveLength(1);
    expect(annsData.reports.map((r) => r.sealed.toString())).toEqual(['sealed']);
    // Being reported is not theirs to see.
    expect((await store.exportData(bob.accountId)).reports).toEqual([]);
    expect(JSON.stringify(annsData.profile)).not.toContain('Bob');
  });

  it('counts for monitoring without naming anyone, and keeps the queue closed', async () => {
    const ann = await person('Ann');
    const health = await createPostgresLifecycleStore(app).health();
    expect(health).toMatchObject({ people: 1, openReports: 0, pendingErasures: 0 });
    expect(JSON.stringify(health)).not.toContain(ann.localpart);
    await expect(app.query('SELECT * FROM messenger_erasures')).rejects.toThrow(
      'permission denied',
    );
  });
});
