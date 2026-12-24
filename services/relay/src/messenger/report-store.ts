import type { Pool } from 'pg';
import { withAccountTx } from '../db/pool.js';
import type { SafetySettings } from './config.js';
import type { MemoryMessengerState } from './memory-store.js';
import { REPORT_RETENTION_DAYS, type ReportCategory } from './reports.js';

/** What a list shows: nothing that the reporter wrote. */
export interface ReportSummary {
  readonly id: string;
  readonly reporterAccountId: string;
  /** Null when the reported name belongs to no account. */
  readonly reportedAccountId: string | null;
  readonly category: ReportCategory;
  readonly messageCount: number;
  readonly createdAt: string;
  readonly closedAt: string | null;
  readonly legalHoldUntil: string | null;
}

export interface NewReport {
  readonly id: string;
  readonly reportedLocalpart: string;
  readonly category: ReportCategory;
  readonly messageCount: number;
  readonly ciphertext: Buffer;
}

export type ReportChange =
  | { readonly action: 'close' }
  | { readonly action: 'hold'; readonly until: string }
  | { readonly action: 'release' };

export interface ReportReader {
  readonly username: string;
  readonly sessionId: string;
}

export interface ReportStore {
  /** False when the person has reached the daily limit. */
  submit(accountId: string, report: NewReport): Promise<boolean>;
  /** Child safety first, then the oldest. At most 100. */
  list(filter: {
    readonly isClosed: boolean;
    readonly limit: number;
    readonly offset: number;
  }): Promise<readonly ReportSummary[]>;
  /** Records the access first. Rejects if that fails. Null when there is no such report. */
  read(id: string, admin: ReportReader): Promise<Buffer | null>;
  /** Records the access as well. False when there is no such report. */
  update(id: string, change: ReportChange, admin: ReportReader): Promise<boolean>;
  /** Deletes what was closed so long ago and is under no hold. Returns how many. */
  purge(retentionDays: number): Promise<number>;
}

const iso = (at: Date): string => at.toISOString();

/** Each method is one call of one function in 009_messenger_reports.sql. */
export function createPostgresReportStore(
  pool: Pool,
  { reportsPerDay }: Pick<SafetySettings, 'reportsPerDay'>,
): ReportStore {
  // Each call commits by itself, and its promise settles after the commit. So a report is returned
  // only once its access record is stored.
  const call = async <T>(sql: string, values: readonly unknown[]): Promise<T | null> =>
    (await pool.query<{ result: T | null }>(sql, [...values])).rows[0]?.result ?? null;

  return {
    submit: async (accountId, { id, reportedLocalpart, category, messageCount, ciphertext }) => {
      const res = await withAccountTx(pool, accountId, (client) =>
        client.query<{ result: boolean }>(
          'SELECT messenger_submit_report($1, $2, $3, $4, $5, $6) AS result',
          [id, reportedLocalpart, category, messageCount, ciphertext, reportsPerDay],
        ),
      );
      return res.rows[0]?.result === true;
    },
    list: async ({ isClosed, limit, offset }) => {
      const res = await pool.query<
        Omit<ReportSummary, 'createdAt' | 'closedAt' | 'legalHoldUntil'> & {
          readonly createdAt: Date;
          readonly closedAt: Date | null;
          readonly legalHoldUntil: Date | null;
        }
      >(
        `SELECT id, reporter_account_id AS "reporterAccountId",
                reported_account_id AS "reportedAccountId", category,
                message_count AS "messageCount", created_at AS "createdAt",
                closed_at AS "closedAt", legal_hold_until AS "legalHoldUntil"
         FROM messenger_list_reports($1, $2, $3)`,
        [isClosed, limit, offset],
      );
      return res.rows.map((row) => ({
        ...row,
        createdAt: iso(row.createdAt),
        closedAt: row.closedAt && iso(row.closedAt),
        legalHoldUntil: row.legalHoldUntil && iso(row.legalHoldUntil),
      }));
    },
    read: (id, admin) =>
      call<Buffer>('SELECT messenger_read_report($1, $2, $3) AS result', [
        id,
        admin.username,
        admin.sessionId,
      ]),
    update: async (id, change, admin) =>
      (await call<boolean>('SELECT messenger_update_report($1, $2, $3, $4, $5) AS result', [
        id,
        change.action,
        change.action === 'hold' ? change.until : null,
        admin.username,
        admin.sessionId,
      ])) === true,
    purge: async (retentionDays) =>
      (await call<number>('SELECT messenger_purge_reports($1) AS result', [retentionDays])) ?? 0,
  };
}

const DAY = 86_400_000;
const MAX_LISTED = 100;

interface ReportRow extends Omit<NewReport, 'reportedLocalpart'> {
  readonly reporterAccountId: string;
  readonly reportedAccountId: string | null;
  readonly createdAt: number;
  readonly closedAt: number | null;
  readonly holdUntil: number | null;
}
export interface ReportAccess {
  readonly reportId: string;
  readonly adminUsername: string;
  readonly adminSessionId: string;
  readonly action: 'read' | ReportChange['action'];
  readonly holdUntil: string | null;
}
/** The two tables. */
export interface MemoryReportData {
  readonly reports: Map<string, ReportRow>;
  readonly accesses: ReportAccess[];
}
export const createMemoryReportData = (): MemoryReportData => ({
  reports: new Map(),
  accesses: [],
});

/** For tests and local runs without a database. */
export function createMemoryReportStore({
  state,
  settings,
  data = createMemoryReportData(),
}: {
  /** Knows the time and who has which Matrix name. */
  readonly state: Pick<MemoryMessengerState, 'now' | 'localparts'>;
  readonly settings: Pick<SafetySettings, 'reportsPerDay'>;
  readonly data?: MemoryReportData;
}): ReportStore {
  const { reports, accesses } = data;
  const isoOrNull = (at: number | null): string | null => (at === null ? null : iso(new Date(at)));
  const record = (
    reportId: string,
    { username, sessionId }: ReportReader,
    action: ReportAccess['action'],
    holdUntil: string | null = null,
  ): void => {
    if (!username || !sessionId) throw new Error('an access needs an admin and a session');
    accesses.push({
      reportId,
      adminUsername: username,
      adminSessionId: sessionId,
      action,
      holdUntil,
    });
  };

  return {
    submit: async (accountId, { reportedLocalpart, ...report }) => {
      const since = state.now() - DAY;
      const sent = [...reports.values()].filter(
        (r) => r.reporterAccountId === accountId && r.createdAt > since,
      );
      if (sent.length >= settings.reportsPerDay) return false;
      const reported = [...state.localparts].find(([, name]) => name === reportedLocalpart);
      reports.set(report.id, {
        ...report,
        reporterAccountId: accountId,
        reportedAccountId: reported?.[0] ?? null,
        createdAt: state.now(),
        closedAt: null,
        holdUntil: null,
      });
      return true;
    },
    list: async ({ isClosed, limit, offset }) => {
      const rank = (r: ReportRow): number => (r.category === 'child_safety' ? 0 : 1);
      const first = Math.max(offset, 0);
      return [...reports.values()]
        .filter((r) => (r.closedAt !== null) === isClosed)
        .sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
        .slice(first, first + Math.min(Math.max(limit, 1), MAX_LISTED))
        .map(({ ciphertext: _, createdAt, closedAt, holdUntil, ...report }) => ({
          ...report,
          createdAt: iso(new Date(createdAt)),
          closedAt: isoOrNull(closedAt),
          legalHoldUntil: isoOrNull(holdUntil),
        }));
    },
    read: async (id, admin) => {
      const report = reports.get(id);
      if (!report) return null;
      record(id, admin, 'read');
      return report.ciphertext;
    },
    update: async (id, change, admin) => {
      const until = change.action === 'hold' ? Date.parse(change.until) : null;
      if (until !== null && !(until > state.now())) {
        throw new Error('a hold must end in the future');
      }
      const report = reports.get(id);
      if (!report) return false;
      record(id, admin, change.action, isoOrNull(until));
      reports.set(
        id,
        change.action === 'close'
          ? { ...report, closedAt: report.closedAt ?? state.now() }
          : { ...report, holdUntil: until },
      );
      return true;
    },
    purge: async (retentionDays) => {
      if (!(retentionDays >= REPORT_RETENTION_DAYS)) throw new Error('retention below 180 days');
      const now = state.now();
      const old = [...reports.values()].filter(
        (r) =>
          r.closedAt !== null &&
          r.closedAt < now - retentionDays * DAY &&
          (r.holdUntil === null || r.holdUntil < now),
      );
      for (const { id } of old) reports.delete(id);
      return old.length;
    },
  };
}
