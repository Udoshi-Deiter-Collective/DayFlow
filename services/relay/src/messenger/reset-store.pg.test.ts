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
  type StoredNotice,
  type StoredPermission,
} from './reset-store-cases.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];
/** Each table with one of its columns. */
const TABLES = [
  ['messenger_reset_permissions', 'id'],
  ['messenger_restart_marks', 'id'],
  ['messenger_restart_answers', 'mark_id'],
  ['messenger_security_notices', 'id'],
] as const;
const ROUNDS = 30;

/** Everything with a time that the store looks at, so that a test can let time pass. */
const TIMES: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  accounts: ['id', ['created_at', 'email_verified_at']],
  passkey_credentials: ['account_id', ['created_at']],
  totp_factors: ['account_id', ['verified_at', 'created_at']],
  refresh_sessions: ['account_id', ['created_at']],
  audit_events: ['account_id', ['created_at']],
  devices: ['account_id', ['created_at', 'approved_at']],
  messenger_reset_permissions: ['account_id', ['created_at', 'expires_at', 'tied_at', 'used_at']],
  messenger_restart_marks: ['account_id', ['created_at']],
  messenger_security_notices: ['account_id', ['happened_at', 'due_at', 'sent_at']],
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
      nameOf: async (accountId) => {
        const res = await owner.query<{ localpart: string }>(
          `INSERT INTO matrix_identities (account_id, localpart) VALUES ($1, $2)
           ON CONFLICT (account_id) DO UPDATE SET localpart = matrix_identities.localpart
           RETURNING localpart`,
          [accountId, `u${randomBytes(16).toString('hex')}`],
        );
        return res.rows[0]?.localpart ?? '';
      },
      openSession: async (accountId, deviceId) => {
        const matrixDeviceId = randomBytes(16).toString('hex');
        await owner.query(
          `INSERT INTO matrix_identities (account_id, localpart) VALUES ($1, $2)
           ON CONFLICT (account_id) DO NOTHING`,
          [accountId, `u${randomBytes(16).toString('hex')}`],
        );
        await owner.query(
          `INSERT INTO matrix_devices (device_id, account_id, localpart, matrix_device_id)
           SELECT $2, i.account_id, i.localpart, $3 FROM matrix_identities i WHERE i.account_id = $1`,
          [accountId, deviceId, matrixDeviceId],
        );
        return matrixDeviceId;
      },
      marks: async (accountId) => {
        const res = await owner.query<{ id: string; deviceId: string | null }>(
          `SELECT id, device_id AS "deviceId" FROM messenger_restart_marks
           WHERE account_id = $1 ORDER BY created_at, id`,
          [accountId],
        );
        return res.rows;
      },
      notices: async (accountId) => {
        const res = await owner.query<StoredNotice>(
          `SELECT id, outcome, sent_as AS "sentAs", attempts FROM messenger_security_notices
           WHERE account_id = $1 ORDER BY happened_at, id`,
          [accountId],
        );
        return res.rows;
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

    it.each(TABLES)('gives the relay role no way to %s', async (table, column) => {
      await actors.granted(ann);
      for (const sql of [
        `SELECT 1 FROM ${table}`,
        `INSERT INTO ${table} DEFAULT VALUES`,
        `UPDATE ${table} SET ${column} = ${column}`,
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
         WHERE p.proname ~ '^messenger_(epoch_ms|factor_facts|[a-z_]+_reset_(permission|outcome)|lock_tied_permission|[a-z_]*restart_mark|[a-z]+_security_notices?)$'
         ORDER BY 1`,
      );
      expect(res.rows.map((r) => r.name)).toEqual([
        'messenger_answer_restart_mark',
        'messenger_claim_security_notices',
        'messenger_epoch_ms',
        'messenger_factor_facts',
        'messenger_finish_security_notice',
        'messenger_grant_reset_permission',
        'messenger_lock_tied_permission',
        'messenger_report_reset_outcome',
        'messenger_restart_mark',
        'messenger_tie_reset_permission',
        'messenger_use_reset_permission',
        'messenger_void_reset_permission',
      ]);
      expect(res.rows.filter((r) => r.is_public)).toEqual([]);
      expect(res.rows.filter((r) => !r.is_relay).map((r) => r.name)).toEqual([
        'messenger_epoch_ms',
        'messenger_lock_tied_permission',
      ]);
    });

    it('does nothing without an account in the transaction', async () => {
      for (const call of [
        "messenger_factor_facts('fam')",
        "messenger_grant_reset_permission('id', 'dev', 'passkey')",
        `messenger_tie_reset_permission('id', 'dev', '${newMasterKey()}')`,
        "messenger_void_reset_permission('id')",
        "messenger_restart_mark('dev')",
        "messenger_answer_restart_mark('dev', 'mark', 'me')",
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
    it('stores no outcome, answer or kind of email that it does not know', async () => {
      const tablet = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
      await driver.advance(60_000);
      const permission = await actors.tied(ann);
      const { localpart, masterKey } = permission;
      await expect(
        driver.store.reportOutcome({ localpart, masterKey, outcome: 'maybe' as 'refused' }),
      ).rejects.toMatchObject({ code: '22023' });
      expect(await actors.use(permission)).toBe(true);
      expect(
        await driver.store.answerMark(ann.accountId, {
          deviceId: tablet.deviceId,
          markId: permission.id,
          answer: 'perhaps' as 'me',
        }),
      ).toBe(false);
      await expect(
        driver.store.finishNotice(permission.id, 'sent' as 'unknown'),
      ).rejects.toMatchObject({ code: '23514' });
      expect(await actors.traces(ann.accountId, permission.id)).toEqual({
        state: 'used',
        events: ['messenger.restarted'],
        marks: [permission.id],
        notices: [{ outcome: null, sentAs: null }],
      });
    });

    it('has stored everything when the yes returns, for a relay that starts after a crash', async () => {
      const permission = await actors.tied(ann);
      expect(await actors.use(permission)).toBe(true);
      // Another process, with connections of its own.
      const later = createDbPool(APP_URL ?? '');
      try {
        const store = createPostgresResetStore(later);
        expect(await store.readMark(ann.accountId, ann.deviceId)).toMatchObject({
          markId: permission.id,
          byThisDevice: true,
        });
        expect(await store.usePermission(permission)).toBe(false);
        await driver.advance(61_000);
        expect(await store.claimNotices(10)).toMatchObject([
          { id: permission.id, kind: 'unknown' },
        ]);
      } finally {
        await later.end();
      }
      expect(await actors.restartEvents(ann.accountId)).toHaveLength(1);
    });

    it('ends as voided without a mark when yes and refusal arrive together', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const permission = await actors.tied(ann);
        const [isAllowed, isRecorded] = await Promise.all(
          round % 2 === 0
            ? [actors.use(permission), actors.report(permission, 'refused')]
            : [
                actors.report(permission, 'refused').then(() => actors.use(permission)),
                actors.report(permission, 'refused'),
              ],
        );
        expect(isRecorded).toBe(true);
        const traces = await actors.traces(ann.accountId, permission.id);
        expect(traces, `round ${round}, allowed ${isAllowed}`).toMatchObject({
          state: 'voided',
          marks: [],
        });
        expect(traces.events.at(-1)).toBe('messenger.restart_refused');
        expect(traces.events.filter((e) => e === 'messenger.restarted')).toHaveLength(
          isAllowed ? 1 : 0,
        );
        await owner.query('DELETE FROM audit_events WHERE account_id = $1', [ann.accountId]);
      }
    });

    it('lets the refusal wait for a yes that takes 3 seconds, and end it', async () => {
      const permission = await actors.tied(ann);
      const { localpart, masterKey } = permission;
      const slow = await app.connect();
      let refusal: Promise<boolean>;
      let isRefusalDone = false;
      try {
        await slow.query('BEGIN');
        const yes = await slow.query<{ allowed: boolean }>(
          'SELECT messenger_use_reset_permission($1, $2, $3) AS allowed',
          [localpart, masterKey, `slow-${permission.id}`],
        );
        expect(yes.rows[0]?.allowed).toBe(true);
        // Synapse gave up after 2 seconds and reports its refusal, before the yes is committed.
        refusal = actors.report(permission, 'refused').then((isRecorded) => {
          isRefusalDone = true;
          return isRecorded;
        });
        await new Promise((resolve) => setTimeout(resolve, 3000));
        expect(isRefusalDone).toBe(false);
        expect(await actors.stateOf(ann.accountId, permission.id)).toBe('granted');
        await slow.query('COMMIT');
      } finally {
        slow.release();
      }
      expect(await refusal).toBe(true);
      expect(await actors.traces(ann.accountId, permission.id)).toEqual({
        state: 'voided',
        events: ['messenger.restarted', 'messenger.restart_refused'],
        marks: [],
        notices: [{ outcome: 'refused', sentAs: null }],
      });
      expect(await actors.use(permission)).toBe(false);
    }, 20_000);

    it('gives one yes to 20 questions from 20 connections', async () => {
      for (let round = 0; round < 5; round += 1) {
        const permission = await actors.tied(ann);
        const answers = await Promise.all(Array.from({ length: 20 }, () => actors.use(permission)));
        expect(answers.filter(Boolean)).toHaveLength(1);
        expect(
          (await driver.marks(ann.accountId)).filter((m) => m.id === permission.id),
        ).toHaveLength(1);
        expect(
          (await driver.notices(ann.accountId)).filter((n) => n.id === permission.id),
        ).toHaveLength(1);
      }
      expect(await actors.restartEvents(ann.accountId)).toHaveLength(5);
    });
  });
});
