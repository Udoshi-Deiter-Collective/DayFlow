import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Pool, PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type AdminRepository, createPostgresAdminRepository } from '../db/admin-repository.js';
import { runMigrations } from '../db/migrate.js';
import { createDbPool, withAccountTx } from '../db/pool.js';
import { createPostgresRepository, type RelayRepository } from '../db/repository.js';
import { newMatrixIdentifiers } from './identifiers.js';
import { createPostgresMessengerStore } from './postgres-store.js';
import type { MatrixDevice, MessengerStore, PendingRevocation } from './store.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];
const HOUR = 3_600_000;

interface Signed {
  readonly account: string;
  readonly device: string;
  readonly family: string;
  readonly session: string;
}
const uid = (prefix: string): string => `${prefix}_${randomBytes(8).toString('hex')}`;
const pair = ({ localpart, matrixDeviceId }: MatrixDevice): MatrixDevice => ({
  localpart,
  matrixDeviceId,
});

describe.skipIf(!MIGRATE_URL || !APP_URL)('messenger store on live Postgres', () => {
  let owner: Pool;
  let app: Pool;
  let store: MessengerStore;
  let repo: RelayRepository;
  let admin: AdminRepository;
  const accounts: string[] = [];

  beforeAll(async () => {
    owner = createDbPool(MIGRATE_URL ?? '');
    app = createDbPool(APP_URL ?? '');
    await runMigrations(owner);
    store = createPostgresMessengerStore(app);
    repo = createPostgresRepository(app);
    admin = createPostgresAdminRepository(app);
  });
  // The queue belongs to no account, so only the owner can empty it.
  beforeEach(async () => {
    await owner.query('DELETE FROM matrix_revocations');
  });
  afterAll(async () => {
    await owner.query('DELETE FROM accounts WHERE id = ANY($1)', [accounts]);
    await owner.query('DELETE FROM matrix_revocations');
    await Promise.all([owner.end(), app.end()]);
  });

  const addSession = async (account: string, device: string): Promise<Signed> => {
    const [family, session] = [uid('fam'), uid('ses')];
    await repo.createRefreshSession(account, {
      id: session,
      familyId: family,
      deviceId: device,
      tokenHash: uid('hash'),
      expiresAt: new Date(Date.now() + HOUR),
    });
    return { account, device, family, session };
  };
  const addDevice = async (account: string, status: 'approved' | 'pending' = 'approved') => {
    const device = uid('dev');
    await repo.createDevice(account, {
      id: device,
      label: 'Browser',
      platform: 'web',
      approvalStatus: status,
      approvedAt: null,
    });
    return addSession(account, device);
  };
  const signUp = async (): Promise<Signed> => {
    const account = uid('acct_msg');
    accounts.push(account);
    await repo.createAccount({
      id: account,
      email: `${account}@example.test`,
      displayName: 'Test',
      emailVerifiedAt: null,
      wrappedDek: randomBytes(48),
    });
    return addDevice(account);
  };
  const open = async ({ account, device, family }: Signed): Promise<MatrixDevice> => {
    const result = await store.openDevice(account, device, family, newMatrixIdentifiers(), null);
    if (result.kind !== 'opened') throw new Error(`expected a session, got ${result.kind}`);
    return result.device;
  };
  const tryOpen = async ({ account, device, family }: Signed, resume: string | null = null) =>
    (await store.openDevice(account, device, family, newMatrixIdentifiers(), resume)).kind;
  /** Read as the owner, so looking does not claim. */
  const queued = async (): Promise<readonly MatrixDevice[]> => {
    const res = await owner.query<MatrixDevice>(
      `SELECT localpart, matrix_device_id AS "matrixDeviceId" FROM matrix_revocations ORDER BY id`,
    );
    return res.rows;
  };
  const mapped = async (device: string): Promise<readonly string[]> => {
    const res = await owner.query<{ id: string }>(
      'SELECT matrix_device_id AS id FROM matrix_devices WHERE device_id = $1',
      [device],
    );
    return res.rows.map((r) => r.id);
  };
  /** Put a mapping in place whatever the state of the account, to see that nothing removes it. */
  const forceMapping = async ({ account, device }: Signed): Promise<string> => {
    const { localpart, matrixDeviceId } = newMatrixIdentifiers();
    await owner.query(
      `INSERT INTO matrix_devices (device_id, account_id, localpart, matrix_device_id)
       VALUES ($1, $2, $3, $4)`,
      [device, account, localpart, matrixDeviceId],
    );
    return matrixDeviceId;
  };
  const makeAllDue = () => owner.query('UPDATE matrix_revocations SET next_attempt_at = NOW()');
  const claimOne = async (): Promise<PendingRevocation> => {
    const [row] = await store.claimDue(1, HOUR);
    if (!row) throw new Error('nothing claimed');
    return row;
  };
  /** A transaction of the relay role that the test steps through by hand. */
  const withOpenTx = async <T>(
    account: string,
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> => {
    const client = await app.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_account_id', $1, true)", [account]);
      return await work(client);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  };
  const pidOf = async (client: PoolClient): Promise<number> => {
    const res = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    return res.rows[0]?.pid ?? 0;
  };
  /**
   * Wait until a connection is blocked by `pid`, so the order of a race is certain. With `behind`,
   * wait until another one is blocked by that connection in turn.
   */
  const someoneWaitsFor = async (pid: number, behind = false): Promise<void> => {
    const blocked = behind
      ? `EXISTS (SELECT 1 FROM unnest(pg_blocking_pids(pid)) AS b(pid)
                 WHERE $1 = ANY(pg_blocking_pids(b.pid)))`
      : '$1 = ANY(pg_blocking_pids(pid))';
    for (let i = 0; i < 200; i += 1) {
      const res = await owner.query(`SELECT 1 FROM pg_stat_activity WHERE ${blocked}`, [pid]);
      if (res.rows.length > 0) return;
      await sleep(10);
    }
    throw new Error('no connection is waiting for the lock');
  };

  describe('openDevice', () => {
    it('stores the candidate', async () => {
      const s = await signUp();
      const candidate = newMatrixIdentifiers();
      expect(await store.openDevice(s.account, s.device, s.family, candidate, null)).toEqual({
        kind: 'opened',
        device: candidate,
      });
      expect(await store.isCurrent(s.account, s.device, candidate)).toBe(true);
      expect(await store.isCurrent(s.account, s.device, newMatrixIdentifiers())).toBe(false);
      expect(await queued()).toEqual([]);
    });

    it('keeps the localpart on a second call and queues the old device', async () => {
      const s = await signUp();
      const [first, second] = [await open(s), await open(s)];
      expect(second.localpart).toBe(first.localpart);
      expect(second.matrixDeviceId).not.toBe(first.matrixDeviceId);
      expect(await store.isCurrent(s.account, s.device, first)).toBe(false);
      expect(await mapped(s.device)).toEqual([second.matrixDeviceId]);
      expect(await queued()).toEqual([first]);
    });

    it('resumes only the current device, and changes nothing either way', async () => {
      const s = await signUp();
      expect(await tryOpen(s, newMatrixIdentifiers().matrixDeviceId)).toBe('resume_mismatch');
      const device = await open(s);
      expect(await tryOpen(s, newMatrixIdentifiers().matrixDeviceId)).toBe('resume_mismatch');
      expect(
        await store.openDevice(
          s.account,
          s.device,
          s.family,
          newMatrixIdentifiers(),
          device.matrixDeviceId,
        ),
      ).toEqual({ kind: 'opened', device });
      expect(await mapped(s.device)).toEqual([device.matrixDeviceId]);
      expect(await queued()).toEqual([]);
    });

    it('refuses a missing, suspended or leaving account', async () => {
      const s = await signUp();
      expect(await tryOpen({ ...s, account: uid('acct') })).toBe('ineligible');
      await admin.updateAccount(s.account, { suspend: true });
      const again = await addSession(s.account, s.device);
      expect(await tryOpen(again)).toBe('ineligible');
      await admin.updateAccount(s.account, { suspend: false });
      expect(await tryOpen(again)).toBe('opened');
      await repo.requestAccountDeletion(s.account, new Date(Date.now() + HOUR));
      expect(await tryOpen(again)).toBe('ineligible');
    });

    it('refuses a pending, revoked or missing device, and one of another account', async () => {
      const [s, other] = [await signUp(), await signUp()];
      expect(await tryOpen(await addDevice(s.account, 'pending'))).toBe('ineligible');
      expect(await tryOpen({ ...s, device: uid('dev') })).toBe('ineligible');
      expect(await tryOpen({ ...s, device: other.device })).toBe('ineligible');
      await repo.revokeDevice(s.account, s.device);
      expect(await tryOpen(await addSession(s.account, s.device))).toBe('ineligible');
    });

    it('refuses a device after sign-out, and one whose refresh session has expired', async () => {
      const s = await signUp();
      await repo.revokeRefreshFamily(s.account, s.family, false);
      expect(await tryOpen(s)).toBe('ineligible');
      const next = await addSession(s.account, s.device);
      expect(await tryOpen(next)).toBe('opened');
      await owner.query('UPDATE refresh_sessions SET expires_at = NOW() WHERE id = $1', [
        next.session,
      ]);
      expect(await tryOpen(next)).toBe('ineligible');
    });

    it('counts only the sign-in that asks, not another one on the same device', async () => {
      const first = await signUp();
      const second = await addSession(first.account, first.device);
      const device = await open(second);
      await repo.revokeRefreshFamily(second.account, second.family, false);
      expect(await queued()).toEqual([device]);
      expect(await tryOpen(second)).toBe('ineligible');
      expect(await tryOpen(second, device.matrixDeviceId)).toBe('ineligible');
      expect(await mapped(second.device)).toEqual([]);
      const isLive = (s: Signed) => store.isSignedIn(s.account, s.device, s.family);
      expect([await isLive(first), await isLive(second)]).toEqual([true, false]);
      expect(await tryOpen(first)).toBe('opened');
    });

    it('knows no family of another account or device', async () => {
      const [s, other] = [await signUp(), await signUp()];
      expect(await tryOpen({ ...s, family: other.family })).toBe('ineligible');
      expect(await store.isSignedIn(s.account, s.device, other.family)).toBe(false);
      expect(await store.isSignedIn(s.account, other.device, other.family)).toBe(false);
    });
  });

  describe('endSessions', () => {
    it('queues one device, or a whole account, once each', async () => {
      const [s, other] = [await signUp(), await signUp()];
      const second = await addDevice(s.account);
      const [a, b, c] = [await open(s), await open(second), await open(other)];
      await store.endSessions(s.account, s.device);
      await store.endSessions(s.account, s.device);
      expect(await queued()).toEqual([a]);
      await store.endSessions(s.account);
      await store.endSessions(s.account);
      expect(await queued()).toEqual([a, b]);
      expect(await store.isCurrent(other.account, other.device, c)).toBe(true);
    });

    it('is harmless after the account is gone', async () => {
      const s = await signUp();
      const device = await open(s);
      await admin.manageAccountDeletion(s.account, 'purge');
      await store.endSessions(s.account);
      expect(await queued()).toEqual([device]);
    });
  });

  describe('revocation queue', () => {
    it('returns due rows oldest first, up to the limit, and counts attempts', async () => {
      const devices = [newMatrixIdentifiers(), newMatrixIdentifiers(), newMatrixIdentifiers()];
      for (const device of devices) await store.enqueueRevocation(device);
      const first = await store.claimDue(2, HOUR);
      expect(first.map(pair)).toEqual(devices.slice(0, 2));
      expect(first[0]).toEqual({
        ...devices[0],
        id: expect.any(String),
        version: '1',
        attempts: 1,
      });
      expect((await store.claimDue(10, HOUR)).map(pair)).toEqual(devices.slice(2));
    });

    it('hides claimed rows until the lease ends', async () => {
      await store.enqueueRevocation(newMatrixIdentifiers());
      expect(await store.claimDue(1, 300)).toHaveLength(1);
      expect(await store.claimDue(1, 300)).toEqual([]);
      await sleep(400);
      expect((await store.claimDue(1, 300)).map((r) => r.attempts)).toEqual([2]);
    });

    it('removes a completed row and delays a rescheduled one', async () => {
      await store.enqueueRevocation(newMatrixIdentifiers());
      const row = await claimOne();
      await store.reschedule(row.id, row.version, 0);
      expect((await claimOne()).id).toBe(row.id);
      await makeAllDue();
      await store.reschedule(row.id, row.version, HOUR);
      expect(await store.claimDue(1, HOUR)).toEqual([]);
      await store.complete(row.id, row.version);
      expect(await queued()).toEqual([]);
    });

    it('version rule: finishing an older attempt keeps a newer request', async () => {
      const device = newMatrixIdentifiers();
      await store.enqueueRevocation(device);
      const old = await claimOne();
      await store.enqueueRevocation(device);
      await store.complete(old.id, old.version);
      await store.reschedule(old.id, old.version, HOUR);
      expect(await claimOne()).toEqual({ ...device, id: old.id, version: '2', attempts: 2 });
      await store.complete(old.id, '2');
      expect(await queued()).toEqual([]);
    });

    it('never gives one row to two claimers', async () => {
      for (let i = 0; i < 40; i += 1) await store.enqueueRevocation(newMatrixIdentifiers());
      const batches = await Promise.all(Array.from({ length: 8 }, () => store.claimDue(10, HOUR)));
      const ids = batches.flat().map((r) => r.id);
      expect(new Set(ids).size).toBe(ids.length);
      const rest = await store.claimDue(100, HOUR);
      expect(ids.length + rest.length).toBe(40);

      // The same with the first claim still uncommitted: the second skips its row and does not wait.
      await makeAllDue();
      await withOpenTx('acct_none', async (client) => {
        const held = await client.query<{ id: string }>(
          'SELECT id FROM messenger_claim_revocations(1, 1000)',
        );
        const others = await store.claimDue(100, HOUR);
        expect(others).toHaveLength(39);
        expect(others.map((r) => r.id)).not.toContain(held.rows[0]?.id);
      });
    });
  });

  describe('every way a session ends queues exactly one revocation', () => {
    const paths: readonly (readonly [string, (s: Signed) => Promise<unknown>])[] = [
      ['user revokes the device', (s) => repo.revokeDevice(s.account, s.device)],
      ['sign-out', (s) => repo.revokeRefreshFamily(s.account, s.family, false)],
      ['refresh token reuse', (s) => repo.revokeRefreshFamily(s.account, s.family, true)],
      [
        'user requests account deletion',
        (s) => repo.requestAccountDeletion(s.account, new Date(Date.now() + HOUR)),
      ],
      ['admin revokes the device', (s) => admin.manageAccountDevice(s.account, s.device, 'revoke')],
      ['admin suspends the account', (s) => admin.updateAccount(s.account, { suspend: true })],
      ['admin revokes all sessions', (s) => admin.revokeAllUserSessions(s.account)],
      ['admin schedules the deletion', (s) => admin.manageAccountDeletion(s.account, 'schedule')],
      ['admin purges the account', (s) => admin.manageAccountDeletion(s.account, 'purge')],
    ];

    it.each(paths)('%s', async (_name, end) => {
      const [s, other] = [await signUp(), await signUp()];
      const [device, untouched] = [await open(s), await open(other)];
      await end(s);
      expect(await queued()).toEqual([device]);
      expect((await claimOne()).version).toBe('1');
      expect(await mapped(s.device)).toEqual([]);
      expect(await mapped(other.device)).toEqual([untouched.matrixDeviceId]);
    });

    it('queues nothing when the revocation rolls back', async () => {
      const s = await signUp();
      const device = await open(s);
      await withOpenTx(s.account, async (client) => {
        await client.query("UPDATE devices SET approval_status = 'revoked' WHERE id = $1", [
          s.device,
        ]);
        const seen = await client.query('SELECT 1 FROM matrix_devices WHERE device_id = $1', [
          s.device,
        ]);
        expect(seen.rows).toEqual([]);
      });
      expect(await queued()).toEqual([]);
      expect(await mapped(s.device)).toEqual([device.matrixDeviceId]);
    });
  });

  describe('changes that do not end a session queue nothing', () => {
    it('refresh token rotation, display name change and approval of another device', async () => {
      const s = await signUp();
      const device = await open(s);
      const waiting = await addDevice(s.account, 'pending');
      const forced = await forceMapping(waiting);
      await repo.rotateRefreshSession(s.account, {
        oldSessionId: s.session,
        newSessionId: uid('ses'),
        familyId: s.family,
        deviceId: s.device,
        newTokenHash: uid('hash'),
        newExpiresAt: new Date(Date.now() + HOUR),
      });
      await repo.updateDisplayName(s.account, 'New name');
      await admin.updateAccount(s.account, { displayName: 'Newer name' });
      await repo.approveDevice(s.account, waiting.device, s.device);
      expect(await queued()).toEqual([]);
      expect(await mapped(s.device)).toEqual([device.matrixDeviceId]);
      expect(await mapped(waiting.device)).toEqual([forced]);
    });

    it('cancelling a deletion', async () => {
      const s = await signUp();
      await repo.requestAccountDeletion(s.account, new Date(Date.now() + HOUR));
      const forced = await forceMapping(s);
      await repo.cancelAccountDeletion(s.account);
      expect(await queued()).toEqual([]);
      expect(await mapped(s.device)).toEqual([forced]);
    });

    it('lifting a suspension', async () => {
      const s = await signUp();
      await admin.updateAccount(s.account, { suspend: true });
      const forced = await forceMapping(s);
      await admin.updateAccount(s.account, { suspend: false });
      expect(await queued()).toEqual([]);
      expect(await mapped(s.device)).toEqual([forced]);
    });
  });

  describe('races', () => {
    const revokeSql = "UPDATE devices SET approval_status = 'revoked' WHERE id = $1";

    it('openDevice waits for a revocation in progress and then refuses', async () => {
      const s = await signUp();
      const { waiting } = await withOpenTx(s.account, async (client) => {
        await client.query(revokeSql, [s.device]);
        const pending = tryOpen(s);
        await someoneWaitsFor(await pidOf(client));
        await client.query('COMMIT');
        return { waiting: pending };
      });
      expect(await waiting).toBe('ineligible');
      expect(await mapped(s.device)).toEqual([]);
    });

    it('a revocation waits for openDevice in progress and then removes its mapping', async () => {
      const s = await signUp();
      const blocker = await owner.connect();
      try {
        // Holding the refresh session stops openDevice after it has locked the device.
        await blocker.query('BEGIN');
        await blocker.query('SELECT 1 FROM refresh_sessions WHERE id = $1 FOR UPDATE', [s.session]);
        const opening = store.openDevice(
          s.account,
          s.device,
          s.family,
          newMatrixIdentifiers(),
          null,
        );
        await someoneWaitsFor(await pidOf(blocker));
        const revoking = repo.revokeDevice(s.account, s.device);
        await someoneWaitsFor(await pidOf(blocker), true);
        await blocker.query('COMMIT');
        const opened = await opening;
        expect(await revoking).toBe(true);
        if (opened.kind !== 'opened') throw new Error('openDevice should have come first');
        expect(await queued()).toEqual([opened.device]);
        expect(await mapped(s.device)).toEqual([]);
      } finally {
        blocker.release();
      }
    });

    it.each([
      ['device revocation', (s: Signed) => repo.revokeDevice(s.account, s.device)],
      ['sign-out', (s: Signed) => repo.revokeRefreshFamily(s.account, s.family, false)],
      ['suspension', (s: Signed) => admin.updateAccount(s.account, { suspend: true })],
      ['purge', (s: Signed) => admin.manageAccountDeletion(s.account, 'purge')],
    ])('%s started together with openDevice never leaves a mapping', async (_name, end) => {
      for (let i = 0; i < 20; i += 1) {
        const s = await signUp();
        await Promise.all(i % 2 === 0 ? [tryOpen(s), end(s)] : [end(s), tryOpen(s)]);
        expect(await mapped(s.device)).toEqual([]);
      }
    });

    it('a sign-out ends the family although a refresh in progress adds a session', async () => {
      const s = await signUp();
      const device = await open(s);
      const { signingOut } = await withOpenTx(s.account, async (client) => {
        // What rotateRefreshSession does, stopped before its commit.
        await client.query('UPDATE refresh_sessions SET rotated_at = NOW() WHERE id = $1', [
          s.session,
        ]);
        await client.query(
          `INSERT INTO refresh_sessions (id, family_id, account_id, device_id, token_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '1 hour')`,
          [uid('ses'), s.family, s.account, s.device, uid('hash')],
        );
        const pending = repo.revokeRefreshFamily(s.account, s.family, false);
        await someoneWaitsFor(await pidOf(client));
        await client.query('COMMIT');
        return { signingOut: pending };
      });
      await signingOut;
      const live = await owner.query(
        'SELECT 1 FROM refresh_sessions WHERE family_id = $1 AND revoked_at IS NULL',
        [s.family],
      );
      expect(live.rows).toHaveLength(1); // the sign-out missed it
      expect(await queued()).toEqual([device]);
      expect(await tryOpen(s)).toBe('ineligible');
      expect(await store.isSignedIn(s.account, s.device, s.family)).toBe(false);
    });

    it('two calls for one device both succeed, with one mapping and one queued', async () => {
      const s = await signUp();
      const [a, b] = await Promise.all([open(s), open(s)]);
      const [current] = await mapped(s.device);
      const old = a.matrixDeviceId === current ? b : a;
      expect([a.matrixDeviceId, b.matrixDeviceId]).toContain(current);
      expect(a.localpart).toBe(b.localpart);
      expect(await queued()).toEqual([old]);
    });

    it('two first devices of one account share a localpart', async () => {
      const s = await signUp();
      const second = await addDevice(s.account);
      const [a, b] = await Promise.all([open(s), open(second)]);
      expect(a.localpart).toBe(b.localpart);
    });

    it.each([
      ['a device revocation', revokeSql, (s: Signed) => s.device],
      [
        'a suspension',
        'UPDATE accounts SET suspended_at = NOW() WHERE id = $1',
        (s: Signed) => s.account,
      ],
    ])('sign-out during %s does not deadlock', async (_name, sql, target) => {
      const s = await signUp();
      const device = await open(s);
      const { waiting } = await withOpenTx(s.account, async (client) => {
        await client.query(sql, [target(s)]);
        const pending = repo.revokeRefreshFamily(s.account, s.family, false);
        await someoneWaitsFor(await pidOf(client));
        // The second statement of revokeDevice and of admin_update_account.
        await client.query(
          'UPDATE refresh_sessions SET revoked_at = NOW() WHERE device_id = $1 AND revoked_at IS NULL',
          [s.device],
        );
        await client.query('COMMIT');
        return { waiting: pending };
      });
      await waiting;
      expect(await queued()).toEqual([device]);
    });
  });

  describe('access', () => {
    it('keeps accounts apart', async () => {
      const [a, b] = [await signUp(), await signUp()];
      const theirs = await open(b);
      const mine = await open(a);
      await withAccountTx(app, a.account, async (c) => {
        for (const table of ['matrix_identities', 'matrix_devices']) {
          const seen = await c.query<{ account_id: string }>(`SELECT account_id FROM ${table}`);
          expect(seen.rows).toEqual([{ account_id: a.account }]);
          const gone = await c.query(`DELETE FROM ${table} WHERE account_id = $1`, [b.account]);
          expect(gone.rowCount).toBe(0);
        }
      });
      const fake = newMatrixIdentifiers();
      await expect(
        withAccountTx(app, a.account, (c) =>
          c.query('INSERT INTO matrix_identities (account_id, localpart) VALUES ($1, $2)', [
            b.account,
            fake.localpart,
          ]),
        ),
      ).rejects.toThrow(/row-level security/i);
      await expect(
        withAccountTx(app, a.account, (c) =>
          c.query(
            `INSERT INTO matrix_devices (device_id, account_id, localpart, matrix_device_id)
             VALUES ($1, $2, $3, $4)`,
            [b.device, b.account, fake.localpart, fake.matrixDeviceId],
          ),
        ),
      ).rejects.toThrow(/row-level security/i);
      await store.endSessions(a.account, b.device);
      expect(await store.isCurrent(a.account, b.device, theirs)).toBe(false);
      expect(await store.isCurrent(b.account, b.device, theirs)).toBe(true);
      expect(await store.isCurrent(a.account, a.device, mine)).toBe(true);
    });

    it.each([
      'SELECT * FROM matrix_revocations',
      "INSERT INTO matrix_revocations (localpart, matrix_device_id) VALUES ('u', 'd')",
      'UPDATE matrix_revocations SET attempts = 0',
      'DELETE FROM matrix_revocations',
    ])('refuses the relay role: %s', async (sql) => {
      await expect(app.query(sql)).rejects.toThrow(/permission denied/i);
    });
  });
});
