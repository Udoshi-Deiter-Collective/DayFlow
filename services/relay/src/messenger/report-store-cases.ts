/** What every report store must do. Run against Postgres and against memory. */

import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { newUlid } from '../crypto/ulid.js';
import { newMatrixIdentifiers } from './identifiers.js';
import type { NewReport, ReportAccess, ReportStore } from './report-store.js';
import { REPORT_RETENTION_DAYS } from './reports.js';

export interface ReportDriver {
  storeWith(reportsPerDay: number): ReportStore;
  /** An account that has a Matrix name. */
  newPerson(): Promise<{ readonly accountId: string; readonly localpart: string }>;
  /** Let time pass for the reports. */
  advance(days: number): Promise<void>;
  /** So many days from now, as the store sees it. */
  inDays(days: number): string;
  accesses(): Promise<readonly ReportAccess[]>;
}

export const ADMIN = { username: 'admin', sessionId: 'session_1' };
export const newReport = (changes: Partial<NewReport> = {}): NewReport => ({
  id: newUlid(),
  reportedLocalpart: newMatrixIdentifiers().localpart,
  category: 'harassment',
  messageCount: 2,
  ciphertext: randomBytes(60),
  ...changes,
});

export function describeReportStore(name: string, createDriver: () => Promise<ReportDriver>): void {
  describe(name, () => {
    let driver: ReportDriver;
    let store: ReportStore;
    let accountId: string;
    beforeEach(async () => {
      driver = await createDriver();
      store = driver.storeWith(100);
      accountId = (await driver.newPerson()).accountId;
    });

    const list = (isClosed = false, limit = 100, offset = 0) =>
      store.list({ isClosed, limit, offset });
    const ids = async (isClosed = false) => (await list(isClosed)).map((r) => r.id);
    const submit = async (changes: Partial<NewReport> = {}): Promise<NewReport> => {
      const report = newReport(changes);
      expect(await store.submit(accountId, report)).toBe(true);
      return report;
    };
    const close = (id: string) => store.update(id, { action: 'close' }, ADMIN);
    const hold = (id: string, until: string) => store.update(id, { action: 'hold', until }, ADMIN);

    it('lists a report without its content', async () => {
      const reported = await driver.newPerson();
      const known = await submit({ reportedLocalpart: reported.localpart });
      const unknown = await submit();
      const row = {
        reporterAccountId: accountId,
        category: 'harassment',
        messageCount: 2,
        createdAt: expect.stringMatching(/Z$/),
        closedAt: null,
        legalHoldUntil: null,
      };
      const listed = await list();
      expect(listed).toHaveLength(2);
      expect(listed).toContainEqual({
        ...row,
        id: known.id,
        reportedAccountId: reported.accountId,
      });
      expect(listed).toContainEqual({ ...row, id: unknown.id, reportedAccountId: null });
    });

    it('puts child safety first, then the oldest, in pages', async () => {
      const expected: string[] = [];
      for (const category of ['spam', 'child_safety', 'threat', 'child_safety'] as const) {
        expected.push((await submit({ category })).id);
        await driver.advance(1);
      }
      const [a, b, c, d] = expected;
      expect(await ids()).toEqual([b, d, a, c]);
      expect((await list(false, 2, 1)).map((r) => r.id)).toEqual([d, a]);
      expect(await list(false, 0, -5)).toHaveLength(1);
    });

    it('takes no more than the limit in a day, for each person', async () => {
      const limited = driver.storeWith(2);
      const send = (who = accountId) => limited.submit(who, newReport());
      expect([await send(), await send(), await send()]).toEqual([true, true, false]);
      expect(await send((await driver.newPerson()).accountId)).toBe(true);
      await driver.advance(1.01);
      expect(await send()).toBe(true);
      expect(await ids()).toHaveLength(4);
    });

    it('returns a report and adds exactly one record for each read', async () => {
      const report = await submit();
      await submit();
      expect(await driver.accesses()).toEqual([]);
      const access = {
        reportId: report.id,
        adminUsername: 'admin',
        adminSessionId: 'session_1',
        action: 'read',
        holdUntil: null,
      };
      expect(await store.read(report.id, ADMIN)).toEqual(report.ciphertext);
      expect(await driver.accesses()).toEqual([access]);
      expect(await store.read(report.id, { ...ADMIN, sessionId: 'session_2' })).toEqual(
        report.ciphertext,
      );
      expect(await driver.accesses()).toEqual([access, { ...access, adminSessionId: 'session_2' }]);
    });

    it('returns nothing to a reader without a name or a session', async () => {
      const { id } = await submit();
      for (const reader of [
        { ...ADMIN, username: '' },
        { ...ADMIN, sessionId: '' },
      ]) {
        await expect(store.read(id, reader)).rejects.toThrow();
        await expect(store.update(id, { action: 'close' }, reader)).rejects.toThrow();
      }
      expect(await driver.accesses()).toEqual([]);
    });

    it('records nothing for a report that does not exist', async () => {
      expect(await store.read('nothing', ADMIN)).toBeNull();
      expect(await close('nothing')).toBe(false);
      expect(await hold('nothing', driver.inDays(3))).toBe(false);
      expect(await driver.accesses()).toEqual([]);
    });

    it('closes, holds and releases, and records each with the end of the hold', async () => {
      const { id } = await submit();
      const until = driver.inDays(30);
      expect(await close(id)).toBe(true);
      const closedAt = (await list(true))[0]?.closedAt;
      expect(closedAt).toEqual(expect.any(String));
      expect(await ids()).toEqual([]);
      expect(await hold(id, until)).toBe(true);
      expect(await list(true)).toMatchObject([{ id, closedAt, legalHoldUntil: until }]);
      expect(await store.update(id, { action: 'release' }, ADMIN)).toBe(true);
      expect(await list(true)).toMatchObject([{ id, closedAt, legalHoldUntil: null }]);
      expect((await driver.accesses()).map((a) => [a.reportId, a.action, a.holdUntil])).toEqual([
        [id, 'close', null],
        [id, 'hold', until],
        [id, 'release', null],
      ]);
    });

    it('closing again does not start the retention anew', async () => {
      const { id } = await submit();
      await close(id);
      await driver.advance(REPORT_RETENTION_DAYS + 1);
      await close(id);
      expect(await store.purge(REPORT_RETENTION_DAYS)).toBe(1);
    });

    it('refuses a hold that has already ended', async () => {
      const { id } = await submit();
      await expect(hold(id, driver.inDays(-1))).rejects.toThrow();
      expect(await list()).toMatchObject([{ legalHoldUntil: null }]);
      expect(await driver.accesses()).toEqual([]);
    });

    it('purges only what was closed long enough ago and is under no hold', async () => {
      const open = await submit();
      const [old, held, ended] = [await submit(), await submit(), await submit()];
      await driver.advance(400 - 181);
      for (const { id } of [old, held, ended]) await close(id);
      await hold(held.id, driver.inDays(365));
      await hold(ended.id, driver.inDays(180));
      await driver.advance(2);
      const recent = await submit();
      await close(recent.id);
      expect(await store.purge(REPORT_RETENTION_DAYS)).toBe(0);
      await driver.advance(179);

      const before = await driver.accesses();
      expect(await store.purge(REPORT_RETENTION_DAYS)).toBe(2);
      expect(await ids()).toEqual([open.id]);
      expect(await ids(true)).toEqual([held.id, recent.id]);
      expect(await store.purge(REPORT_RETENTION_DAYS)).toBe(0);
      // The record of who read a report outlives it.
      expect(await driver.accesses()).toEqual(before);

      await store.update(held.id, { action: 'release' }, ADMIN);
      expect(await store.purge(REPORT_RETENTION_DAYS)).toBe(1);
      expect(await ids(true)).toEqual([recent.id]);
    });

    it.each([179, 0, -1, Number.NaN])('refuses to purge after %d days', async (days) => {
      const { id } = await submit();
      await close(id);
      await driver.advance(1000);
      await expect(store.purge(days)).rejects.toThrow();
      expect(await ids(true)).toEqual([id]);
    });
  });
}
