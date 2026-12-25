import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresAdminRepository } from '../db/admin-repository.js';
import { runMigrations } from '../db/migrate.js';
import { createDbPool, withAccountTx } from '../db/pool.js';
import { createPostgresRepository } from '../db/repository.js';
import { newMatrixIdentifiers } from './identifiers.js';
import { createPostgresSafetyStore } from './postgres-safety-store.js';
import { createPostgresMessengerStore } from './postgres-store.js';
import {
  type Actors,
  accountNameOf,
  type BandHistoryRow,
  createActors,
  HOUR,
  newToken,
  type SafetyDriver,
  uid,
} from './safety-store-actors.js';
import { describeSafetyStore } from './safety-store-cases.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];
const ROUNDS = 60;

const TABLES: Readonly<Record<string, readonly string[]>> = {
  messaging_profiles: ['account_id'],
  messaging_band_changes: ['account_id'],
  messenger_invites: ['inviter_account_id'],
  messenger_contacts: ['account_low', 'account_high'],
  messenger_blocks: ['blocker_account_id', 'blocked_account_id'],
  messenger_redeem_attempts: ['account_id'],
};
/** Everything with a time, so that a test can let time pass by moving it back. */
const TIMES: Readonly<Record<string, readonly string[]>> = {
  messaging_profiles: ['review_since', 'self_changed_at'],
  messenger_invites: ['created_at', 'expires_at', 'used_at', 'revoked_at'],
  messenger_contacts: ['updated_at'],
  messenger_blocks: ['created_at'],
  messenger_redeem_attempts: ['created_at'],
  messenger_room_jobs: ['next_attempt_at'],
};

describe.skipIf(!MIGRATE_URL || !APP_URL)('on live Postgres', () => {
  let owner: Pool;
  let app: Pool;
  const accounts: string[] = [];

  const clean = async (): Promise<void> => {
    await owner.query('DELETE FROM accounts WHERE id = ANY($1)', [accounts.splice(0)]);
    // Other files leave sessions behind, and endDisallowedSessions rightly ends those too.
    await owner.query('DELETE FROM matrix_devices');
    // These belong to no account.
    await owner.query('DELETE FROM matrix_revocations');
    await owner.query('DELETE FROM messenger_room_jobs');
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

  const createDriver = async (): Promise<SafetyDriver> => {
    await clean();
    const repo = createPostgresRepository(app);
    return {
      repo,
      admin: createPostgresAdminRepository(app),
      messenger: createPostgresMessengerStore(app),
      storeWith: (settings) => createPostgresSafetyStore(app, settings),
      newAccount: async () => {
        const id = uid('acct_safe');
        accounts.push(id);
        await repo.createAccount({
          id,
          email: `${id}@example.test`,
          displayName: accountNameOf(id),
          emailVerifiedAt: null,
          wrappedDek: randomBytes(48),
        });
        return id;
      },
      age: async (accountId, days) => {
        await owner.query(
          "UPDATE accounts SET created_at = created_at - $2 * INTERVAL '1 day' WHERE id = $1",
          [accountId, days],
        );
      },
      advance: async (ms) => {
        for (const [table, columns] of Object.entries(TIMES)) {
          const moved = columns.map((c) => `${c} = ${c} - $1 * INTERVAL '1 millisecond'`);
          await owner.query(`UPDATE ${table} SET ${moved.join(', ')}`, [ms]);
        }
      },
      bandHistory: async (accountId) => {
        const res = await owner.query<BandHistoryRow>(
          `SELECT old_band AS "oldBand", new_band AS "newBand", admin_username AS "adminUsername"
           FROM messaging_band_changes WHERE account_id = $1 ORDER BY id`,
          [accountId],
        );
        return res.rows;
      },
    };
  };

  describeSafetyStore('Postgres safety store', createDriver);

  describe('the database itself', () => {
    let driver: SafetyDriver;
    let actors: Actors;
    beforeEach(async () => {
      driver = await createDriver();
      actors = createActors(driver);
    });

    const mappings = async (accountId: string): Promise<number> => {
      const res = await owner.query('SELECT 1 FROM matrix_devices WHERE account_id = $1', [
        accountId,
      ]);
      return res.rows.length;
    };
    const statusOf = async (p: string, q: string): Promise<string | undefined> => {
      const res = await owner.query<{ status: string }>(
        `SELECT status FROM messenger_contacts
         WHERE account_low IN ($1, $2) AND account_high IN ($1, $2)`,
        [p, q],
      );
      return res.rows[0]?.status;
    };
    /** Runs the round many times and returns every result. A round that rejects fails the test. */
    const rounds = async <T>(count: number, round: (i: number) => Promise<T>) => {
      const results: T[] = [];
      for (let i = 0; i < count; i += 1) results.push(await round(i));
      return results;
    };

    describe('gives the relay role no way around the functions', () => {
      it.each([...Object.keys(TABLES), 'messenger_room_jobs'])('to %s', async (table) => {
        for (const sql of [
          `SELECT 1 FROM ${table}`,
          `INSERT INTO ${table} DEFAULT VALUES`,
          `DELETE FROM ${table}`,
          `TRUNCATE ${table}`,
        ]) {
          await expect(app.query(sql)).rejects.toMatchObject({ code: '42501' });
        }
        const res = await owner.query<{ column: string }>(
          `SELECT column_name AS column FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = $1 AND is_identity = 'NO'`,
          [table],
        );
        expect(res.rows.length).toBeGreaterThan(0);
        const columns = await owner.query<{ any: boolean }>(
          `SELECT has_any_column_privilege(
             'dayflow_app', $1, 'SELECT, INSERT, UPDATE, REFERENCES') AS any`,
          [table],
        );
        expect(columns.rows).toEqual([{ any: false }]);
        for (const { column } of res.rows) {
          await expect(app.query(`UPDATE ${table} SET ${column} = NULL`)).rejects.toMatchObject({
            code: '42501',
          });
        }
      });

      it.each([
        'messenger_me()',
        "messenger_lock_account('a')",
        "messenger_lock_pair('a', 'b')",
        "messenger_active_band('a', '{}')",
        "messenger_pair_allows('a', 'b', 'link', '{}')",
        "messenger_enqueue_room_job('a', 'b', FALSE)",
        "messenger_end_account_sessions('a')",
      ])('to the helper %s', async (call) => {
        await expect(app.query(`SELECT ${call}`)).rejects.toMatchObject({ code: '42501' });
        // It exists: only the right to call it is missing.
        await expect(
          withAccountTx(owner, 'a', (c) => c.query(`SELECT ${call}`)),
        ).resolves.toBeDefined();
      });

      it('and every function to the app role alone', async () => {
        const res = await owner.query<{ name: string }>(
          `SELECT p.proname AS name FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'messenger\\_%'
             AND EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                         WHERE a.grantee = 0)`,
        );
        expect(res.rows).toEqual([]);
      });
    });

    it('refuses a call for a person without an account set', async () => {
      const [ann, ben] = [await actors.person(), await actors.person()];
      const contact = await actors.connect(ann, ben);
      await actors.invite(ann);
      await actors.store.block(ann, { localpart: await actors.nameOf(await actors.person()) });
      for (const call of [
        "messenger_get_profile('{}')",
        `messenger_set_profile('18+', 'A', '${newMatrixIdentifiers().localpart}')`,
        'messenger_require_review()',
        "messenger_create_invite('i', 'link', 'h', 60, '{}', 1, 1, 1)",
        'messenger_list_invites()',
        "messenger_revoke_invite((SELECT 'x'))",
        "messenger_redeem_invite('h', '{}', 1, 1)",
        'messenger_list_contacts()',
        `messenger_answer_request('${contact}', TRUE, '{}')`,
        `messenger_remove_contact('${contact}')`,
        `messenger_block('${contact}', NULL)`,
        "messenger_unblock('x')",
        'messenger_list_blocks()',
      ]) {
        await expect(app.query(`SELECT * FROM ${call}`), call).rejects.toThrow(
          'no current account',
        );
      }
      expect(await statusOf(ann, ben)).toBe('accepted');
    });

    it('fails, instead of calling everyone deleted, if its owner were subject to RLS', async () => {
      const name = await actors.nameOf(await actors.person());
      const client = await owner.connect();
      const role = uid('role');
      const ask = () =>
        client.query('SELECT messenger_policy_facts($1) AS facts', [[name]]).then((r) => r.rows[0]);
      try {
        await client.query('BEGIN');
        expect(await ask()).toMatchObject({ facts: { deleted: [] } });
        await client.query(`CREATE ROLE ${role} NOSUPERUSER NOBYPASSRLS`);
        await client.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${role}`);
        await client.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${role}`);
        await client.query(`ALTER FUNCTION messenger_policy_facts(TEXT[]) OWNER TO ${role}`);
        await expect(ask()).rejects.toThrow('row-level security');
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });

    it('answers the policy for 50 people', async () => {
      const people = await Promise.all(Array.from({ length: 50 }, () => actors.person()));
      const names = await Promise.all(people.map(actors.nameOf));
      const facts = await actors.store.policyFacts([...names, newMatrixIdentifiers().localpart]);
      expect([facts.people.length, facts.deleted.length]).toEqual([50, 1]);
    });

    it('removes every row of a deleted account', async () => {
      const [ann, ben, cem] = [await actors.person(), await actors.person(), await actors.person()];
      await actors.connect(ann, ben);
      await actors.connect(cem, ann);
      await actors.invite(ann);
      await actors.store.block(ann, { localpart: await actors.nameOf(ben) });
      await actors.store.block(cem, { localpart: await actors.nameOf(ann) });
      await actors.store.redeemInvite(ann, newToken());
      const count = async (table: string): Promise<number> => {
        const where = (TABLES[table] ?? []).map((column) => `${column} = $1`).join(' OR ');
        return (await owner.query(`SELECT 1 FROM ${table} WHERE ${where}`, [ann])).rows.length;
      };
      for (const table of Object.keys(TABLES)) expect(await count(table)).toBeGreaterThan(0);
      await driver.admin.manageAccountDeletion(ann, 'purge');
      for (const table of Object.keys(TABLES)) expect(await count(table)).toBe(0);
    });

    describe('has one safe outcome when requests arrive together', () => {
      it('two people redeem one invite', async () => {
        const [ben, cem] = [await actors.person(), await actors.person()];
        const winners = await rounds(ROUNDS, async () => {
          const token = await actors.invite(await actors.person(), 'link');
          const results = await Promise.all(
            [ben, cem].map((p) => actors.store.redeemInvite(p, token)),
          );
          const won = results.filter((id) => id !== null);
          await owner.query('DELETE FROM messenger_redeem_attempts');
          await owner.query('DELETE FROM messenger_contacts');
          return won.length;
        });
        expect(winners).toEqual(Array(ROUNDS).fill(1));
      });

      it('two people redeem each other’s invites', async () => {
        const outcomes = await rounds(ROUNDS, async () => {
          const [ann, ben] = [await actors.person(), await actors.person()];
          const [fromAnn, fromBen] = [await actors.invite(ann), await actors.invite(ben)];
          const results = await Promise.all([
            actors.store.redeemInvite(ben, fromAnn),
            actors.store.redeemInvite(ann, fromBen),
          ]);
          return [results.filter((id) => id !== null).length, await statusOf(ann, ben)];
        });
        expect(outcomes).toEqual(Array(ROUNDS).fill([1, 'requested']));
      });

      it.each(['block', 'remove'] as const)('accept against %s', async (kind) => {
        const outcomes = await rounds(ROUNDS, async (i) => {
          const [ann, ben] = [await actors.person(), await actors.person()];
          const contact = await actors.request(ann, ben);
          const accept = () => actors.store.answerRequest(ann, contact, true);
          const end = async () => {
            if (kind === 'block') await actors.store.block(ben, { contactId: contact });
            else expect(await actors.store.removeContact(ben, contact)).toBe(true);
          };
          await Promise.all(i % 2 === 0 ? [accept(), end()] : [end(), accept()]);
          return [await statusOf(ann, ben), await actors.mayWrite(ann, ben)];
        });
        expect(outcomes).toEqual(Array(ROUNDS).fill(['removed', false]));
      });

      it('redeem against block', async () => {
        const outcomes = await rounds(ROUNDS, async (i) => {
          const [ann, ben] = [await actors.person(), await actors.person()];
          const [token, localpart] = [await actors.invite(ann), await actors.nameOf(ben)];
          const redeem = () => actors.store.redeemInvite(ben, token);
          const block = () => actors.store.block(ann, { localpart });
          await Promise.all(i % 2 === 0 ? [redeem(), block()] : [block(), redeem()]);
          return (await actors.store.listContacts(ann)).length;
        });
        expect(outcomes).toEqual(Array(ROUNDS).fill(0));
      });

      it('redeem against the purge of the inviter', async () => {
        await rounds(ROUNDS, async (i) => {
          const [ann, ben] = [await actors.person(), await actors.person()];
          const token = await actors.invite(ann);
          const redeem = () => actors.store.redeemInvite(ben, token);
          const purge = () => driver.admin.manageAccountDeletion(ann, 'purge');
          await Promise.all(i % 2 === 0 ? [redeem(), purge()] : [purge(), redeem()]);
          expect(await actors.store.listContacts(ben)).toEqual([]);
        });
      });

      it('16 invites end at the limit', async () => {
        const ann = await actors.person();
        const made = await Promise.all(
          Array.from({ length: 16 }, () => actors.store.createInvite(ann, 'code', newToken())),
        );
        expect(made.filter((invite) => invite !== null)).toHaveLength(10);
      });

      it('16 wrong codes end at 5', async () => {
        const ann = await actors.person();
        await Promise.all(
          Array.from({ length: 16 }, () => actors.store.redeemInvite(ann, newToken())),
        );
        const res = await owner.query(
          'SELECT 1 FROM messenger_redeem_attempts WHERE account_id = $1',
          [ann],
        );
        expect(res.rows).toHaveLength(5);
      });

      it('a job is claimed once, whoever asks', async () => {
        for (let i = 0; i < 30; i += 1) {
          const ben = await actors.nameOf(await actors.person());
          await actors.store.block(await actors.person(), { localpart: ben });
        }
        const claims = await Promise.all(
          Array.from({ length: 16 }, () => actors.store.claimRoomJobs(5, HOUR)),
        );
        const ids = claims.flat().map((job) => job.id);
        expect(new Set(ids).size).toBe(ids.length);
        const rest = await actors.store.claimRoomJobs(100, HOUR);
        expect(new Set([...ids, ...rest.map((job) => job.id)]).size).toBe(30);
        expect(ids.length + rest.length).toBe(30);
      });

      it('a job is never claimed at the version of a block without that block', async () => {
        const claims = await rounds(10, async (i) => {
          const [ann, ben] = [await actors.person(), await actors.person()];
          await actors.store.removeContact(ann, await actors.connect(ann, ben));
          const localpart = await actors.nameOf(ben);
          // Work that comes first, so that the block commits while the claim is running.
          await owner.query(
            `INSERT INTO messenger_room_jobs
               (actor_localpart, other_localpart, unignore, next_attempt_at)
             SELECT 'filler' || n, n, FALSE, NOW() - INTERVAL '1 hour'
             FROM generate_series(1, 20000) AS n`,
          );
          // Otherwise Postgres may still plan for the few rows it last counted, and take 12 seconds.
          await owner.query('ANALYZE messenger_room_jobs');
          let claiming: ReturnType<typeof actors.store.claimRoomJobs> = Promise.resolve([]);
          await withAccountTx(app, ann, async (client) => {
            await client.query('SELECT messenger_block(NULL, $1)', [localpart]);
            claiming = actors.store.claimRoomJobs(30_000, HOUR);
            await sleep(10 + i * 5);
          });
          const jobs = await claiming;
          await owner.query('DELETE FROM messenger_room_jobs');
          return jobs
            .filter((job) => job.otherLocalpart === localpart)
            .map((job) => `version ${job.version}, blocked ${job.isBlocked}`);
        });
        // At least one round must have hit the moment, or this shows nothing.
        expect(new Set(claims.flat())).toEqual(new Set(['version 2, blocked true']));
      });
    });

    describe('ends sessions', () => {
      it.each<readonly [string, (account: string) => Promise<unknown>]>([
        ['requireReview', (a) => actors.store.requireReview(a)],
        ['endSessions', (a) => driver.messenger.endSessions(a)],
        ['setProfile', (a) => actors.store.setProfile(a, { ageBand: '16-17', displayName: 'A' })],
        [
          'adminSetAgeBand',
          (a) => actors.storeWith({ minorsEnabled: false }).adminSetAgeBand(a, '16-17', 'root'),
        ],
      ])('%s waits for a session being opened, and ends it', async (_name, end) => {
        const ann = await actors.person();
        const { localpart, matrixDeviceId } = newMatrixIdentifiers();
        const device = uid('dev');
        await driver.repo.createDevice(ann, {
          id: device,
          label: 'Browser',
          platform: 'web',
          approvalStatus: 'approved',
          approvedAt: null,
        });
        let ending: Promise<unknown> = Promise.resolve();
        // The locks and the row of openDevice.
        await withAccountTx(app, ann, async (client) => {
          await client.query('SELECT 1 FROM accounts WHERE id = $1 FOR SHARE', [ann]);
          await client.query(
            `INSERT INTO matrix_devices (device_id, account_id, localpart, matrix_device_id)
             VALUES ($1, $2, $3, $4)`,
            [device, ann, localpart, matrixDeviceId],
          );
          const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
          ending = end(ann);
          for (let i = 0; ; i += 1) {
            const waiting = await owner.query(
              'SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
              [rows[0]?.pid],
            );
            if (waiting.rows.length > 0) break;
            if (i === 200) throw new Error('nobody waits for the session being opened');
            await sleep(10);
          }
        });
        await ending;
        expect(await mappings(ann)).toBe(0);
        expect(await actors.ended()).toEqual([matrixDeviceId]);
      });

      it('does not deadlock with sign-outs, expiry, closing and other relays', async () => {
        const off = actors.storeWith({ minorsEnabled: false });
        await rounds(ROUNDS / 2, async () => {
          const people = await Promise.all([1, 2, 3].map(() => actors.person('16-17')));
          const [ann = '', ben = '', cem = ''] = people;
          for (const who of people) {
            for (let i = 0; i < 3; i += 1) await actors.openSession(who);
          }
          await owner.query(
            "UPDATE matrix_devices SET expiry_check_at = NOW() - INTERVAL '1 minute' WHERE account_id = ANY($1)",
            [people],
          );
          const devices = await driver.repo.listDevices(ann);
          await Promise.all([
            off.endDisallowedSessions(),
            off.endDisallowedSessions(),
            actors.store.requireReview(ann),
            driver.messenger.endSessions(ben),
            driver.messenger.endExpired(100),
            driver.admin.updateAccount(cem, { suspend: true }),
            ...devices.map((device) => driver.repo.revokeDevice(ann, device.id)),
          ]);
          for (const who of people) expect(await mappings(who)).toBe(0);
        });
      });

      it('queues a session once that expires at the same time', async () => {
        const mia = await actors.person('13-15');
        const session = await actors.openSession(mia);
        await owner.query('UPDATE refresh_sessions SET expires_at = NOW() WHERE account_id = $1', [
          mia,
        ]);
        await owner.query('UPDATE matrix_devices SET expiry_check_at = NOW()');
        await Promise.all([
          actors.storeWith({ minorsEnabled: false }).endDisallowedSessions(),
          driver.messenger.endExpired(100),
        ]);
        const queued = await driver.messenger.claimDue(10, HOUR);
        expect(queued.map((r) => [r.matrixDeviceId, r.version])).toEqual([
          [session.matrixDeviceId, '1'],
        ]);
      });
    });
  });
});
