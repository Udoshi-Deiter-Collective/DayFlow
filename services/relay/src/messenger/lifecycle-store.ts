/** The end of messenger data: erasure at the homeserver, export, and counts for monitoring. */

import type { Pool } from 'pg';
import { withAccountTx } from '../db/pool.js';
import type { MemoryReportData } from './report-store.js';
import type { SafetyStore } from './safety-store.js';

export interface PendingErasure {
  readonly localpart: string;
  readonly version: string;
  readonly attempts: number;
}

/** One person's data as the relay holds it. Reports are still sealed. */
export interface MessengerExportData {
  readonly matrixName: string | null;
  readonly profile: object | null;
  readonly ageBandChanges: readonly object[];
  readonly contacts: readonly object[];
  readonly openInvites: readonly object[];
  readonly blocks: readonly object[];
  readonly reports: readonly (Readonly<Record<string, unknown>> & {
    readonly id: string;
    readonly sealed: Buffer;
  })[];
}

export interface LifecycleStore {
  /** Take due erasures and hide them from other callers for `leaseMs`. */
  claimErasures(limit: number, leaseMs: number): Promise<readonly PendingErasure[]>;
  completeErasure(localpart: string, version: string): Promise<void>;
  rescheduleErasure(localpart: string, version: string, delayMs: number): Promise<void>;
  exportData(accountId: string): Promise<MessengerExportData>;
  /** Counts and ages, by name. Never anything that names a person. */
  health(): Promise<Readonly<Record<string, number | null>>>;
}

type StoredReport = Readonly<Record<string, unknown>> & {
  readonly id: string;
  readonly sealed: string;
};

/** Each method is one call of one function in 017_messenger_lifecycle.sql. */
export function createPostgresLifecycleStore(pool: Pool): LifecycleStore {
  return {
    claimErasures: async (limit, leaseMs) =>
      (
        await pool.query<PendingErasure>(
          'SELECT localpart, version, attempts FROM messenger_claim_erasures($1, $2)',
          [limit, leaseMs],
        )
      ).rows,
    completeErasure: async (localpart, version) => {
      await pool.query('SELECT messenger_complete_erasure($1, $2)', [localpart, version]);
    },
    rescheduleErasure: async (localpart, version, delayMs) => {
      await pool.query('SELECT messenger_reschedule_erasure($1, $2, $3)', [
        localpart,
        version,
        delayMs,
      ]);
    },
    exportData: async (accountId) => {
      const res = await withAccountTx(pool, accountId, (client) =>
        client.query<{
          result: Omit<MessengerExportData, 'reports'> & { reports: StoredReport[] };
        }>('SELECT messenger_export() AS result'),
      );
      const result = res.rows[0]?.result;
      if (!result) throw new Error('the export returned nothing');
      return {
        ...result,
        reports: result.reports.map((r) => ({ ...r, sealed: Buffer.from(r.sealed, 'base64') })),
      };
    },
    health: async () =>
      (
        await pool.query<{ result: Record<string, number | null> }>(
          'SELECT messenger_health() AS result',
        )
      ).rows[0]?.result ?? {},
  };
}

/** For tests and local runs without a database. Without a trigger, erasures are added by hand. */
export function createMemoryLifecycleStore({
  safety,
  reports,
  erasures = new Map(),
  now = Date.now,
}: {
  readonly safety: SafetyStore;
  readonly reports?: MemoryReportData;
  /** By localpart, with the time at which each is due. */
  readonly erasures?: Map<string, PendingErasure & { readonly dueAt: number }>;
  readonly now?: () => number;
}): LifecycleStore {
  return {
    claimErasures: async (limit, leaseMs) => {
      const due = [...erasures.values()].filter((e) => e.dueAt <= now()).slice(0, limit);
      return due.map((e) => {
        const claimed = { ...e, attempts: e.attempts + 1, dueAt: now() + leaseMs };
        erasures.set(e.localpart, claimed);
        return { localpart: e.localpart, version: e.version, attempts: claimed.attempts };
      });
    },
    completeErasure: async (localpart, version) => {
      if (erasures.get(localpart)?.version === version) erasures.delete(localpart);
    },
    rescheduleErasure: async (localpart, version, delayMs) => {
      const row = erasures.get(localpart);
      if (row?.version === version) erasures.set(localpart, { ...row, dueAt: now() + delayMs });
    },
    exportData: async (accountId) => {
      const [matrixName, profile, contacts, openInvites, blocks] = await Promise.all([
        safety.localpartOf(accountId),
        safety.getProfile(accountId),
        safety.listContacts(accountId),
        safety.listInvites(accountId),
        safety.listBlocks(accountId),
      ]);
      return {
        matrixName,
        profile,
        ageBandChanges: [],
        contacts,
        openInvites,
        blocks,
        reports: [...(reports?.reports.values() ?? [])]
          .filter((r) => r.reporterAccountId === accountId)
          .map((r) => ({ id: r.id, category: r.category, sealed: r.ciphertext })),
      };
    },
    health: async () => ({ pendingErasures: erasures.size }),
  };
}
