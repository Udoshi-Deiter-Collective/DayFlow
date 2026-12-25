import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresAdminRepository } from '../db/admin-repository.js';
import { runMigrations } from '../db/migrate.js';
import { createDbPool } from '../db/pool.js';
import { createPostgresRepository } from '../db/repository.js';
import { createPostgresResetStore } from './postgres-reset-store.js';
import {
  createResetActors,
  describeResetStore,
  newMasterKey,
  type Person,
  type ResetDriver,
  type StoredPermission,
} from './reset-store-cases.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];
const TABLES = ['messenger_reset_permissions'];
const ROUNDS = 30;

/** Everything with a time that the store looks at, so that a test can let time pass. */
const TIMES: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  accounts: ['id', ['created_at', 'email_verified_at']],
  passkey_credentials: ['account_id', ['created_at']],
  totp_factors: ['account_id', ['verified_at', 'created_at']],
  refresh_sessions: ['account_id', ['created_at']],
  audit_events: ['account_id', ['created_at']],
  messenger_reset_permissions: ['account_id', ['created_at', 'expires_at', 'tied_at']],
};

describe.skipIf(!MIGRATE_URL || !APP_URL)('on live Postgres', () => {
  let owner: Pool;
  let app: Pool;
  const accounts: string[] = [];

  const clean = async (): Promise<void> => {
    await owner.query("DELETE FROM admin_audit_log WHERE admin_username = 'admin'");
    await owner.query('DELETE FROM accounts WHERE id = ANY($1)', [accounts.splice(0)]);
  };
  beforeAll(async () => {
    owner = createDbPool(MIGRATE_URL ?? '');
    app = createDbPool(APP_URL ?? '');
    await runMigrations(owner);
  });
  afterAll(async () => {
    await clean();
    await Promise.all([owner.end(), app.end()]);
  });

  const createDriver = async (): Promise<ResetDriver> => {
    await clean();
    const repo = createPostgresRepository(app);
    return {
      store: createPostgresResetStore(app),
      repo,
      admin: createPostgresAdminRepository(app),
      newAccount: async (email = 'with_account') => {
        const id = `acct_reset_${randomBytes(8).toString('hex')}`;
        accounts.push(id);
        await repo.createAccount({
          id,
          email: `${id}@example.test`,
          displayName: 'Someone',
          emailVerifiedAt: email === 'with_account' ? new Date().toISOString() : null,
          wrappedDek: randomBytes(48),
        });
        if (email === 'later') {
          await owner.query(
            "UPDATE accounts SET created_at = created_at - INTERVAL '1 hour' WHERE id = $1",
            [id],
          );
          await repo.markEmailVerified(id);
        }
        return id;
      },
      advance: async (ms) => {
        const by = [ms / 1000];
        for (const [table, [key, columns]] of Object.entries(TIMES)) {
          const moved = columns.map((c) => `${c} = ${c} - $1 * INTERVAL '1 second'`).join(', ');
          await owner.query(`UPDATE ${table} SET ${moved} WHERE ${key} = ANY($2)`, [
            ...by,
            accounts,
          ]);
        }
        await owner.query(
          `UPDATE admin_audit_log SET created_at = created_at - $1 * INTERVAL '1 second'
           WHERE admin_username = 'admin'`,
          by,
        );
      },
      permissions: async (accountId) => {
        const res = await owner.query<StoredPermission>(
          `SELECT id, device_id AS "deviceId", method, state, master_key AS "masterKey"
           FROM messenger_reset_permissions WHERE account_id = $1 ORDER BY created_at, id`,
          [accountId],
        );
        return res.rows;
      },
      deleteDevice: async (accountId, deviceId) => {
        await owner.query('DELETE FROM devices WHERE account_id = $1 AND id = $2', [
          accountId,
          deviceId,
        ]);
      },
    };
  };

  describeResetStore('Postgres reset store', createDriver);

  describe('the database itself', () => {
    let driver: ResetDriver;
    let actors: ReturnType<typeof createResetActors>;
    let ann: Person;
    beforeEach(async () => {
      driver = await createDriver();
      actors = createResetActors(driver);
      ann = await actors.person();
    });

    it.each(TABLES)('gives the relay role no way to %s', async (table) => {
      await actors.granted(ann);
      for (const sql of [
        `SELECT 1 FROM ${table}`,
        `INSERT INTO ${table} DEFAULT VALUES`,
        `UPDATE ${table} SET created_at = NOW()`,
        `DELETE FROM ${table}`,
        `TRUNCATE ${table}`,
      ]) {
        await expect(app.query(sql)).rejects.toMatchObject({ code: '42501' });
      }
      const res = await owner.query(
        `SELECT has_any_column_privilege('dayflow_app', $1, 'SELECT, INSERT, UPDATE, REFERENCES')
                  AS columns, relrowsecurity AS rls
         FROM pg_class WHERE oid = $1::regclass`,
        [table],
      );
      expect(res.rows).toEqual([{ columns: false, rls: true }]);
    });

    it('lets PUBLIC call none of the functions, and the relay role no helper', async () => {
      const res = await owner.query<{ name: string; is_public: boolean; is_relay: boolean }>(
        `SELECT p.proname AS name,
                EXISTS (
                  SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                  WHERE a.grantee = 0) AS is_public,
                has_function_privilege('dayflow_app', p.oid, 'EXECUTE') AS is_relay
         FROM pg_proc p
         WHERE p.proname ~ '^messenger_(epoch_ms|factor_facts|[a-z]+_reset_permission)$'
         ORDER BY 1`,
      );
      expect(res.rows.map((r) => r.name)).toEqual([
        'messenger_epoch_ms',
        'messenger_factor_facts',
        'messenger_grant_reset_permission',
        'messenger_tie_reset_permission',
        'messenger_void_reset_permission',
      ]);
      expect(res.rows.filter((r) => r.is_public)).toEqual([]);
      expect(res.rows.filter((r) => !r.is_relay).map((r) => r.name)).toEqual([
        'messenger_epoch_ms',
      ]);
    });

    it('does nothing without an account in the transaction', async () => {
      for (const call of [
        "messenger_factor_facts('fam')",
        "messenger_grant_reset_permission('id', 'dev', 'passkey')",
        `messenger_tie_reset_permission('id', 'dev', '${newMasterKey()}')`,
        "messenger_void_reset_permission('id')",
      ]) {
        await expect(app.query(`SELECT ${call}`)).rejects.toThrow('no current account');
      }
    });

    it('stores nothing that is not a public key or a known method', async () => {
      const id = await actors.granted(ann);
      await expect(actors.tie(ann, id, 'short')).rejects.toMatchObject({ code: '23514' });
      await expect(actors.tie(ann, id, `${newMasterKey()}=`)).rejects.toMatchObject({
        code: '23514',
      });
      await expect(
        driver.store.grantPermission(ann.accountId, {
          id: 'other',
          deviceId: ann.deviceId,
          method: 'sms' as 'email',
        }),
      ).rejects.toMatchObject({ code: '23514' });
      // The failed grant ended nothing: its transaction was rolled back.
      expect(await driver.permissions(ann.accountId)).toMatchObject([
        { id, state: 'granted', masterKey: null },
      ]);
    });

    it('ties one of two keys that arrive together', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const id = await actors.granted(ann);
        const keys = [newMasterKey(), newMasterKey()];
        const results = await Promise.all(keys.map((key) => actors.tie(ann, id, key)));
        const winners = keys.filter((_key, i) => results[i] !== null);
        expect(winners).toHaveLength(1);
        const stored = (await driver.permissions(ann.accountId)).find((p) => p.id === id);
        expect(stored?.masterKey).toBe(winners[0]);
      }
    });

    it('leaves one permission open when several are given together', async () => {
      const laptop = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
      for (let round = 0; round < ROUNDS; round += 1) {
        await Promise.all([actors.grant(ann), actors.grant(laptop), actors.grant(ann)]);
        const open = (await driver.permissions(ann.accountId)).filter((p) => p.state === 'granted');
        expect(open).toHaveLength(1);
      }
    });

    it('lets a void and a tie that arrive together end as void', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const id = await actors.granted(ann);
        const key = newMasterKey();
        const [, isVoided] = await Promise.all([
          actors.tie(ann, id, key),
          driver.store.voidPermission(ann.accountId, id),
        ]);
        expect(isVoided).toBe(true);
        expect(await actors.tie(ann, id, key)).toBeNull();
      }
    });
  });
});
