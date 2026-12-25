import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AdminRepository, createPostgresAdminRepository } from './admin-repository.js';
import { runMigrations } from './migrate.js';
import { createDbPool, withAccountTx } from './pool.js';
import { createPostgresRepository, type RelayRepository } from './repository.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];

interface Session {
  readonly accountId: string;
  readonly deviceId: string;
  readonly familyId: string;
  readonly sessionId: string;
}

interface Stores {
  readonly repo: RelayRepository;
  readonly admin: AdminRepository;
}

const revocations: ReadonlyArray<
  readonly [string, (stores: Stores, session: Session) => Promise<unknown>]
> = [
  ['a sign-out', ({ repo }, s) => repo.revokeRefreshFamily(s.accountId, s.familyId, false)],
  ['a device revocation', ({ repo }, s) => repo.revokeDevice(s.accountId, s.deviceId)],
  [
    'a device revocation by an admin',
    ({ admin }, s) => admin.manageAccountDevice(s.accountId, s.deviceId, 'revoke'),
  ],
  ['an admin ending all sessions', ({ admin }, s) => admin.revokeAllUserSessions(s.accountId)],
  ['a suspension', ({ admin }, s) => admin.updateAccount(s.accountId, { suspend: true })],
];

describe.skipIf(!MIGRATE_URL || !APP_URL)('ending a session while its token is refreshed', () => {
  let migratorPool: Pool;
  let appPool: Pool;
  let stores: Stores;
  const accounts: string[] = [];

  beforeAll(async () => {
    migratorPool = createDbPool(MIGRATE_URL ?? '');
    appPool = createDbPool(APP_URL ?? '');
    await runMigrations(migratorPool);
    stores = {
      repo: createPostgresRepository(appPool),
      admin: createPostgresAdminRepository(appPool),
    };
  });

  afterAll(async () => {
    for (const id of accounts) {
      await withAccountTx(appPool, id, (c) => c.query('DELETE FROM accounts WHERE id = $1', [id]));
    }
    await appPool.end();
    await migratorPool.end();
  });

  async function signIn(): Promise<Session> {
    const suffix = randomBytes(6).toString('hex');
    const session: Session = {
      accountId: `acct_${suffix}`,
      deviceId: `dev_${suffix}`,
      familyId: `fam_${suffix}`,
      sessionId: `sess_${suffix}`,
    };
    const now = new Date();
    await stores.repo.createAccount({
      id: session.accountId,
      email: `${suffix}@example.test`,
      displayName: 'Race',
      emailVerifiedAt: now.toISOString(),
      wrappedDek: randomBytes(48),
    });
    accounts.push(session.accountId);
    await stores.repo.createDevice(session.accountId, {
      id: session.deviceId,
      label: 'Browser',
      platform: 'web',
      approvalStatus: 'approved',
      approvedAt: now.toISOString(),
    });
    await stores.repo.createRefreshSession(session.accountId, {
      id: session.sessionId,
      familyId: session.familyId,
      deviceId: session.deviceId,
      tokenHash: randomBytes(32).toString('hex'),
      expiresAt: new Date(now.getTime() + 60_000),
    });
    return session;
  }

  const refresh = (s: Session): Promise<boolean> =>
    stores.repo.rotateRefreshSession(s.accountId, {
      oldSessionId: s.sessionId,
      newSessionId: `${s.sessionId}_next`,
      familyId: s.familyId,
      deviceId: s.deviceId,
      newTokenHash: randomBytes(32).toString('hex'),
      newExpiresAt: new Date(Date.now() + 60_000),
    });

  async function liveSessions(s: Session): Promise<number> {
    return withAccountTx(appPool, s.accountId, async (c) => {
      const res = await c.query(
        'SELECT id FROM refresh_sessions WHERE account_id = $1 AND revoked_at IS NULL',
        [s.accountId],
      );
      return res.rows.length;
    });
  }

  /**
   * Waits until this many statements are stuck behind the blocker, directly or in a queue. Other test
   * files use the same database, and their waits must not count.
   */
  async function waitForBlocked(blockerPid: number, count: number): Promise<void> {
    await expect
      .poll(
        async () => {
          const res = await migratorPool.query<{ blocked: number }>(
            `WITH RECURSIVE waits AS MATERIALIZED (
               SELECT pid, pg_blocking_pids(pid) AS behind FROM pg_stat_activity
               WHERE datname = current_database()
             ), queue AS (
               SELECT $1::int AS pid
               UNION
               SELECT waits.pid FROM waits JOIN queue ON queue.pid = ANY (waits.behind)
             )
             SELECT COUNT(*)::int - 1 AS blocked FROM queue`,
            [blockerPid],
          );
          return res.rows[0]?.blocked;
        },
        { timeout: 5_000, interval: 20 },
      )
      .toBe(count);
  }

  it.each(revocations)('%s also ends the session that a refresh is creating', async (_, revoke) => {
    const session = await signIn();
    const blocker = await appPool.connect();
    try {
      // Hold the old session, so that the refresh is under way when the revocation starts.
      const { rows } = await blocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      const blockerPid = rows[0]?.pid ?? 0;
      await blocker.query('BEGIN');
      await blocker.query("SELECT set_config('app.current_account_id', $1, true)", [
        session.accountId,
      ]);
      await blocker.query('SELECT 1 FROM refresh_sessions WHERE id = $1 FOR UPDATE', [
        session.sessionId,
      ]);
      const refreshing = refresh(session);
      await waitForBlocked(blockerPid, 1);
      const revoking = revoke(stores, session);
      await waitForBlocked(blockerPid, 2);
      await blocker.query('COMMIT');

      expect(await refreshing).toBe(true);
      await revoking;
      expect(await liveSessions(session)).toBe(0);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
  });

  it.each(revocations)('%s during a refresh also ends the messenger session', async (_, revoke) => {
    const session = await signIn();
    const localpart = `u${randomBytes(16).toString('hex')}`;
    await migratorPool.query(
      'INSERT INTO matrix_identities (account_id, localpart) VALUES ($1, $2)',
      [session.accountId, localpart],
    );
    await migratorPool.query(
      `INSERT INTO matrix_devices (device_id, account_id, localpart, matrix_device_id)
       VALUES ($1, $2, $3, $4)`,
      [session.deviceId, session.accountId, localpart, randomBytes(16).toString('hex')],
    );
    await Promise.all([refresh(session), revoke(stores, session)]);
    expect(await liveSessions(session)).toBe(0);
    const left = await migratorPool.query('SELECT 1 FROM matrix_devices WHERE account_id = $1', [
      session.accountId,
    ]);
    expect(left.rows).toHaveLength(0);
  });

  it.each(revocations)('%s that comes first makes the refresh fail', async (_, revoke) => {
    const session = await signIn();
    await revoke(stores, session);
    expect(await refresh(session)).toBe(false);
    expect(await liveSessions(session)).toBe(0);
  });
});
