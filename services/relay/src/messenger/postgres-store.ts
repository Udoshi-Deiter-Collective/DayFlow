import type { Pool, PoolClient } from 'pg';
import { lockAccountSessions, withAccountTx } from '../db/pool.js';
import type { MatrixDevice, MessengerStore, PendingRevocation } from './store.js';

/** One session per DayFlow device. Triggers in 007_messenger.sql queue every mapping that goes. */
export function createPostgresMessengerStore(pool: Pool): MessengerStore {
  /**
   * A sign-out revokes the whole family, but misses a session that a refresh adds at that moment.
   * So one revoked session ends the family, whatever else it holds.
   */
  const isFamilyLive = async (
    client: PoolClient,
    accountId: string,
    deviceId: string,
    familyId: string,
  ): Promise<boolean> => {
    const res = await client.query<{ live: boolean | null }>(
      `SELECT BOOL_AND(revoked_at IS NULL) AND BOOL_OR(expires_at > NOW()) AS live
       FROM refresh_sessions
       WHERE account_id = $1 AND device_id = $2 AND family_id = $3`,
      [accountId, deviceId, familyId],
    );
    return res.rows[0]?.live === true;
  };

  /**
   * Lock what makes the device eligible: account, then device, then refresh sessions. Revocations
   * lock in the same order. So a revocation either finishes first and is seen here, or waits and
   * finds the new mapping. The device lock also makes two calls for one device take turns.
   */
  const lockEligible = async (
    client: PoolClient,
    accountId: string,
    deviceId: string,
    familyId: string,
  ): Promise<boolean> => {
    const account = await client.query(
      `SELECT 1 FROM accounts
       WHERE id = $1 AND suspended_at IS NULL AND deletion_scheduled_for IS NULL
       FOR SHARE`,
      [accountId],
    );
    if (account.rows.length === 0) return false;
    const device = await client.query(
      `SELECT 1 FROM devices
       WHERE account_id = $1 AND id = $2 AND approval_status = 'approved'
       FOR NO KEY UPDATE`,
      [accountId, deviceId],
    );
    if (device.rows.length === 0) return false;
    // Those of every family: revoking any of them ends the mapping, so it must wait for this
    // transaction.
    await client.query(
      `SELECT 1 FROM refresh_sessions
       WHERE account_id = $1 AND device_id = $2 AND revoked_at IS NULL AND expires_at > NOW()
       FOR SHARE`,
      [accountId, deviceId],
    );
    // Its own statement, to see what was committed while the one above waited.
    return isFamilyLive(client, accountId, deviceId, familyId);
  };

  const currentDevice = async (
    client: PoolClient,
    accountId: string,
    deviceId: string,
  ): Promise<MatrixDevice | null> => {
    const res = await client.query<MatrixDevice>(
      `SELECT localpart, matrix_device_id AS "matrixDeviceId"
       FROM matrix_devices WHERE account_id = $1 AND device_id = $2`,
      [accountId, deviceId],
    );
    return res.rows[0] ?? null;
  };

  /** The first localpart stays for the life of the account. */
  const localpartOf = async (
    client: PoolClient,
    accountId: string,
    candidate: string,
  ): Promise<string> => {
    await client.query(
      `INSERT INTO matrix_identities (account_id, localpart) VALUES ($1, $2)
       ON CONFLICT (account_id) DO NOTHING`,
      [accountId, candidate],
    );
    const res = await client.query<{ localpart: string }>(
      'SELECT localpart FROM matrix_identities WHERE account_id = $1',
      [accountId],
    );
    const row = res.rows[0];
    if (!row) throw new Error('Failed to store the Matrix identity');
    return row.localpart;
  };

  return {
    openDevice: (accountId, deviceId, familyId, candidate, resumeDeviceId) =>
      withAccountTx(pool, accountId, async (client) => {
        if (!(await lockEligible(client, accountId, deviceId, familyId))) {
          return { kind: 'ineligible' };
        }
        if (resumeDeviceId !== null) {
          const current = await currentDevice(client, accountId, deviceId);
          return current?.matrixDeviceId === resumeDeviceId
            ? { kind: 'opened', device: current }
            : { kind: 'resume_mismatch' };
        }
        const localpart = await localpartOf(client, accountId, candidate.localpart);
        await client.query('DELETE FROM matrix_devices WHERE account_id = $1 AND device_id = $2', [
          accountId,
          deviceId,
        ]);
        await client.query(
          `INSERT INTO matrix_devices (device_id, account_id, localpart, matrix_device_id)
           VALUES ($1, $2, $3, $4)`,
          [deviceId, accountId, localpart, candidate.matrixDeviceId],
        );
        return {
          kind: 'opened',
          device: { localpart, matrixDeviceId: candidate.matrixDeviceId },
        };
      }),
    isSignedIn: (accountId, deviceId, familyId) =>
      withAccountTx(pool, accountId, (client) =>
        isFamilyLive(client, accountId, deviceId, familyId),
      ),
    isCurrent: (accountId, deviceId, device) =>
      withAccountTx(pool, accountId, async (client) => {
        const res = await client.query(
          `SELECT 1 FROM matrix_devices m
           JOIN devices d ON d.id = m.device_id AND d.approval_status = 'approved'
           JOIN accounts a ON a.id = m.account_id
             AND a.suspended_at IS NULL AND a.deletion_scheduled_for IS NULL
           WHERE m.account_id = $1 AND m.device_id = $2
             AND m.localpart = $3 AND m.matrix_device_id = $4`,
          [accountId, deviceId, device.localpart, device.matrixDeviceId],
        );
        return res.rows.length > 0;
      }),
    endSessions: async (accountId, deviceId) => {
      await withAccountTx(pool, accountId, async (client) => {
        // Two statements that delete the same rows can meet them in a different order and deadlock,
        // so everything that ends the sessions of an account takes this lock first (D-52).
        await lockAccountSessions(client, accountId);
        await client.query(
          `DELETE FROM matrix_devices
           WHERE account_id = $1 AND ($2::text IS NULL OR device_id = $2)`,
          [accountId, deviceId ?? null],
        );
      });
    },
    endExpired: async (limit) => {
      const res = await pool.query<{ checked: number }>(
        'SELECT messenger_end_expired($1) AS checked',
        [limit],
      );
      return res.rows[0]?.checked ?? 0;
    },
    enqueueRevocation: async ({ localpart, matrixDeviceId }) => {
      await pool.query('SELECT messenger_enqueue_revocation($1, $2)', [localpart, matrixDeviceId]);
    },
    claimDue: async (limit, leaseMs) => {
      const res = await pool.query<PendingRevocation>(
        `SELECT id, localpart, matrix_device_id AS "matrixDeviceId", version, attempts
         FROM messenger_claim_revocations($1, $2)`,
        [limit, leaseMs],
      );
      return res.rows;
    },
    complete: async (id, version) => {
      await pool.query('SELECT messenger_complete_revocation($1, $2)', [id, version]);
    },
    reschedule: async (id, version, delayMs) => {
      await pool.query('SELECT messenger_reschedule_revocation($1, $2, $3)', [
        id,
        version,
        delayMs,
      ]);
    },
  };
}
