import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Pool, PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresAdminRepository } from '../db/admin-repository.js';
import { runMigrations } from '../db/migrate.js';
import { createDbPool } from '../db/pool.js';
import { createPostgresRepository } from '../db/repository.js';
import { newMatrixIdentifiers } from './identifiers.js';
import { createPostgresReportStore, type ReportAccess, type ReportStore } from './report-store.js';
import { ADMIN, describeReportStore, newReport, type ReportDriver } from './report-store-cases.js';
import { REPORT_RETENTION_DAYS } from './reports.js';
import { uid } from './safety-store-actors.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];
const TABLES = ['messenger_reports', 'messenger_report_access'];
const ROUNDS = 60;

describe.skipIf(!MIGRATE_URL || !APP_URL)('on live Postgres', () => {
  let owner: Pool;
  let app: Pool;
  const accounts: string[] = [];

  const clean = async (): Promise<void> => {
    await owner.query('DELETE FROM accounts WHERE id = ANY($1)', [accounts.splice(0)]);
    for (const table of TABLES) await owner.query(`DELETE FROM ${table}`);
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

  const createDriver = async (): Promise<ReportDriver> => {
    await clean();
    return {
      storeWith: (reportsPerDay) => createPostgresReportStore(app, { reportsPerDay }),
      newPerson: async () => {
        const accountId = uid('acct_report');
        const { localpart } = newMatrixIdentifiers();
        accounts.push(accountId);
        await createPostgresRepository(app).createAccount({
          id: accountId,
          email: `${accountId}@example.test`,
          displayName: 'Someone',
          emailVerifiedAt: null,
          wrappedDek: randomBytes(48),
        });
        await owner.query('INSERT INTO matrix_identities (account_id, localpart) VALUES ($1, $2)', [
          accountId,
          localpart,
        ]);
        return { accountId, localpart };
      },
      advance: async (days) => {
        const moved = ['created_at', 'closed_at', 'legal_hold_until'].map(
          (c) => `${c} = ${c} - $1 * INTERVAL '1 day'`,
        );
        await owner.query(`UPDATE messenger_reports SET ${moved.join(', ')}`, [days]);
      },
      inDays: (days) => new Date(Date.now() + days * 86_400_000).toISOString(),
      accesses: async () => {
        const res = await owner.query<
          Omit<ReportAccess, 'holdUntil'> & { readonly holdUntil: Date | null }
        >(
          `SELECT report_id AS "reportId", admin_username AS "adminUsername",
                  admin_session_id AS "adminSessionId", action, hold_until AS "holdUntil"
           FROM messenger_report_access ORDER BY id`,
        );
        return res.rows.map((r) => ({ ...r, holdUntil: r.holdUntil?.toISOString() ?? null }));
      },
    };
  };

  describeReportStore('Postgres report store', createDriver);

  describe('the database itself', () => {
    let driver: ReportDriver;
    let store: ReportStore;
    beforeEach(async () => {
      driver = await createDriver();
      store = driver.storeWith(1000);
    });

    const submit = async (): Promise<string> => {
      const report = newReport();
      expect(await store.submit((await driver.newPerson()).accountId, report)).toBe(true);
      return report.id;
    };
    /** Reports that a purge would delete. */
    const oldReports = async (count: number): Promise<readonly string[]> => {
      const { accountId } = await driver.newPerson();
      const reports = Array.from({ length: count }, () => newReport());
      for (const report of reports) {
        await store.submit(accountId, report);
        await store.update(report.id, { action: 'close' }, ADMIN);
      }
      await driver.advance(REPORT_RETENTION_DAYS + 1);
      return reports.map((r) => r.id);
    };
    const exists = async (id: string): Promise<boolean> =>
      (await owner.query('SELECT 1 FROM messenger_reports WHERE id = $1', [id])).rows.length === 1;
    const holdOf = (id: string) =>
      store.update(id, { action: 'hold', until: driver.inDays(30) }, ADMIN);
    const purge = () => store.purge(REPORT_RETENTION_DAYS);
    /** Runs `work` in a transaction that stays open until `meanwhile` has done its part. */
    const during = async <T>(
      work: (client: PoolClient) => Promise<unknown>,
      meanwhile: () => Promise<T>,
    ): Promise<T> => {
      const client = await app.connect();
      try {
        await client.query('BEGIN');
        await work(client);
        const result = meanwhile();
        let isSettled = false;
        void result.finally(() => {
          isSettled = true;
        });
        await sleep(300);
        expect(isSettled).toBe(false); // it waits
        await client.query('COMMIT');
        return await result;
      } finally {
        client.release();
      }
    };

    it.each(TABLES)('gives the relay role no way to %s', async (table) => {
      await submit();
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

    it('lets PUBLIC call none of the functions', async () => {
      const res = await owner.query<{ name: string; is_public: boolean }>(
        `SELECT p.proname AS name, EXISTS (
           SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
           WHERE a.grantee = 0) AS is_public
         FROM pg_proc p WHERE p.proname ~ '^messenger_[a-z]+_reports?$'`,
      );
      expect(res.rows).toHaveLength(5);
      expect(res.rows.filter((r) => r.is_public)).toEqual([]);
    });

    it('refuses a report without an account, and one without a limit', async () => {
      const call = "messenger_submit_report('r', 'u', 'spam', 1, '\\x00', 5)";
      await expect(app.query(`SELECT ${call}`)).rejects.toThrow('no current account');
      const { accountId } = await driver.newPerson();
      const unlimited = createPostgresReportStore(app, {
        reportsPerDay: null as unknown as number,
      });
      expect(await unlimited.submit(accountId, newReport())).toBe(false);
    });

    it('keeps a report when the accounts of both are purged', async () => {
      const [reporter, reported] = [await driver.newPerson(), await driver.newPerson()];
      const report = newReport({ reportedLocalpart: reported.localpart });
      await store.submit(reporter.accountId, report);
      const admin = createPostgresAdminRepository(app);
      for (const { accountId } of [reporter, reported]) {
        await admin.manageAccountDeletion(accountId, 'purge');
      }
      const ids = [reporter.accountId, reported.accountId];
      expect((await owner.query('SELECT 1 FROM accounts WHERE id = ANY($1)', [ids])).rows).toEqual(
        [],
      );
      expect(await store.list({ isClosed: false, limit: 10, offset: 0 })).toMatchObject([
        {
          id: report.id,
          reporterAccountId: reporter.accountId,
          reportedAccountId: reported.accountId,
        },
      ]);
      expect(await store.read(report.id, ADMIN)).toEqual(report.ciphertext);
    });

    it('stops at the limit when 16 reports arrive together', async () => {
      const { accountId } = await driver.newPerson();
      const limited = driver.storeWith(10);
      const results = await Promise.all(
        Array.from({ length: 16 }, () => limited.submit(accountId, newReport())),
      );
      expect(results.filter(Boolean)).toHaveLength(10);
    });

    describe('when the access record cannot be written', () => {
      const CHECK = 'messenger_test_refuse';
      afterAll(async () => {
        await owner.query(`ALTER TABLE messenger_report_access DROP CONSTRAINT IF EXISTS ${CHECK}`);
        await owner.query(`DROP TRIGGER IF EXISTS ${CHECK} ON messenger_report_access`);
        await owner.query(`DROP FUNCTION IF EXISTS ${CHECK}()`);
      });

      const expectNothing = async (id: string): Promise<void> => {
        const ciphertext = (
          await owner.query('SELECT ciphertext FROM messenger_reports WHERE id = $1', [id])
        ).rows[0].ciphertext as Buffer;
        const error = await store.read(id, ADMIN).then(
          () => null,
          (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(Error);
        const shown = JSON.stringify(error, Object.getOwnPropertyNames(error));
        expect(shown).not.toContain(ciphertext.toString('hex'));
        await expect(holdOf(id)).rejects.toThrow();
        await expect(store.update(id, { action: 'close' }, ADMIN)).rejects.toThrow();
        expect(await store.list({ isClosed: false, limit: 10, offset: 0 })).toMatchObject([
          { id, closedAt: null, legalHoldUntil: null },
        ]);
        expect(await driver.accesses()).toEqual([]);
      };

      it('returns no report and changes nothing', async () => {
        const id = await submit();
        await owner.query(
          `ALTER TABLE messenger_report_access ADD CONSTRAINT ${CHECK} CHECK (report_id = '')`,
        );
        await expectNothing(id);
        await owner.query(`ALTER TABLE messenger_report_access DROP CONSTRAINT ${CHECK}`);
        expect(await store.read(id, ADMIN)).not.toBeNull();
      });

      // The row with the report has reached the relay by then.
      it('returns no report either when that shows only at the commit', async () => {
        const id = await submit();
        await owner.query(
          `CREATE FUNCTION ${CHECK}() RETURNS trigger LANGUAGE plpgsql
           AS $$ BEGIN RAISE EXCEPTION 'refused at the commit'; END; $$`,
        );
        await owner.query(
          `CREATE CONSTRAINT TRIGGER ${CHECK} AFTER INSERT ON messenger_report_access
           DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${CHECK}()`,
        );
        await expectNothing(id);
        await owner.query(`DROP TRIGGER ${CHECK} ON messenger_report_access`);
        expect(await store.read(id, ADMIN)).not.toBeNull();
      });
    });

    describe('a hold and a purge at the same moment', () => {
      const setHold = (id: string) => (client: PoolClient) =>
        client.query("SELECT messenger_update_report($1, 'hold', $2, 'admin', 'session')", [
          id,
          driver.inDays(30),
        ]);

      it('the purge waits for a hold being set, and then spares the report', async () => {
        const [held = '', other = ''] = await oldReports(2);
        expect(await during(setHold(held), purge)).toBe(1);
        expect([await exists(held), await exists(other)]).toEqual([true, false]);
      });

      it('a hold that comes too late is refused, not confirmed', async () => {
        const [id = ''] = await oldReports(1);
        const before = await driver.accesses();
        const isHeld = await during(
          (client) => client.query('SELECT messenger_purge_reports(180)'),
          () => holdOf(id),
        );
        expect([isHeld, await exists(id)]).toEqual([false, false]);
        expect(await driver.accesses()).toEqual(before);
      });

      it('a read that comes too late returns nothing and records nothing', async () => {
        const [id = ''] = await oldReports(1);
        const before = await driver.accesses();
        const report = await during(
          (client) => client.query('SELECT messenger_purge_reports(180)'),
          () => store.read(id, ADMIN),
        );
        expect(report).toBeNull();
        expect(await driver.accesses()).toEqual(before);
      });

      it('never deletes a report whose hold was confirmed', async () => {
        const ids = await oldReports(ROUNDS);
        const outcomes = { held: 0, gone: 0 };
        for (const [i, id] of ids.entries()) {
          // Put the others out of reach, so that each purge races for one row.
          await owner.query(
            `UPDATE messenger_reports SET closed_at = NOW() - CASE WHEN id = $1
             THEN INTERVAL '181 days' ELSE INTERVAL '1 day' END`,
            [id],
          );
          const calls = i % 2 === 0 ? [holdOf(id), purge()] : [purge(), holdOf(id)];
          const results = await Promise.all(calls);
          const isHeld = results.includes(true);
          expect(await exists(id)).toBe(isHeld);
          expect(results).toContain(isHeld ? 0 : 1);
          outcomes[isHeld ? 'held' : 'gone'] += 1;
        }
        console.log(`Holds against purges: ${JSON.stringify(outcomes)}`);
      });
    });
  });
});
