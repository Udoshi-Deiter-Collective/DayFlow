/**
 * Storage for end-to-end encrypted sync. Every value is ciphertext or an opaque name; nothing here
 * can be decrypted by the relay.
 *
 * Every write locks the account's vault row first. That gives changes their positions in commit
 * order, so a reader that has seen position N never misses an earlier one, and it keeps the byte
 * count exact.
 */

import type { Pool, PoolClient } from 'pg';
import { withAccountTx } from './pool.js';

export interface SyncVault {
  readonly id: string;
  readonly kdf: string;
  readonly salt: Buffer;
  readonly byPassphrase: Buffer;
  readonly byRecovery: Buffer;
}
export interface SyncItem {
  readonly doc: string;
  readonly data: Buffer;
}
export interface StoredSyncItem extends SyncItem {
  readonly seq: number;
}
export interface SyncPage {
  readonly items: readonly StoredSyncItem[];
  /** The last position in the vault. More changes follow when the page ends before it. */
  readonly lastSeq: number;
}
export interface SyncAppended {
  readonly first: number;
  readonly last: number;
  /** How many changes each document in the request now has, so a client knows when to merge them. */
  readonly counts: Readonly<Record<string, number>>;
}

/** The request names a vault that was replaced or deleted. */
export class VaultChangedError extends Error {
  override readonly name = 'VaultChangedError';
}
/** The account has used its space. */
export class SyncFullError extends Error {
  override readonly name = 'SyncFullError';
}

export interface SyncStore {
  getVault(accountId: string): Promise<SyncVault | null>;
  /** Create a vault, or replace the one named `replaces` together with everything in it. */
  putVault(accountId: string, vault: SyncVault, replaces: string | null): Promise<void>;
  deleteVault(accountId: string, vaultId: string): Promise<void>;
  readItems(accountId: string, vaultId: string, after: number): Promise<SyncPage>;
  appendItems(
    accountId: string,
    vaultId: string,
    items: readonly SyncItem[],
  ): Promise<SyncAppended>;
  /** Append a whole document and delete its changes up to and including `upTo`. */
  putSnapshot(accountId: string, vaultId: string, item: SyncItem, upTo: number): Promise<void>;
  listFiles(accountId: string, vaultId: string): Promise<readonly string[]>;
  readFile(accountId: string, vaultId: string, tag: string): Promise<Buffer | null>;
  putFile(accountId: string, vaultId: string, tag: string, data: Buffer): Promise<void>;
  deleteFile(accountId: string, vaultId: string, tag: string): Promise<void>;
}

const PAGE_ROWS = 500;
const PAGE_BYTES = 4 * 1024 * 1024;
/** What a row costs beyond its data. Counted too, or many tiny rows could fill the disk for free. */
export const ROW_BYTES = 512;
const sizeOf = (items: readonly SyncItem[]): number =>
  items.reduce((sum, i) => sum + i.data.length + ROW_BYTES, 0);

/** Items up to the page size, and always at least one. */
const pageOf = (items: readonly StoredSyncItem[]): readonly StoredSyncItem[] => {
  let total = 0;
  const end = items.findIndex((i) => {
    total += i.data.length;
    return total > PAGE_BYTES;
  });
  return end === -1 ? items : items.slice(0, Math.max(end, 1));
};

export function createPostgresSyncStore(pool: Pool, quotaBytes: number): SyncStore {
  /** Run `work` with the vault row locked, then add what it stored to the byte count. */
  const writing = <T>(
    accountId: string,
    vaultId: string,
    work: (
      client: PoolClient,
      lastSeq: number,
    ) => Promise<{ readonly result: T; readonly grew: number; readonly lastSeq?: number }>,
  ): Promise<T> =>
    withAccountTx(pool, accountId, async (client) => {
      const found = await client.query<{ last_seq: string; bytes: string }>(
        'SELECT last_seq, bytes FROM sync_vaults WHERE account_id = $1 AND id = $2 FOR UPDATE',
        [accountId, vaultId],
      );
      const vault = found.rows[0];
      if (!vault) throw new VaultChangedError();
      const before = Number(vault.last_seq);
      const { result, grew, lastSeq } = await work(client, before);
      const bytes = Number(vault.bytes) + grew;
      if (grew > 0 && bytes > quotaBytes) throw new SyncFullError();
      await client.query('UPDATE sync_vaults SET last_seq = $2, bytes = $3 WHERE account_id = $1', [
        accountId,
        lastSeq ?? before,
        bytes,
      ]);
      return result;
    });

  /** Reading needs the vault to be current too, in the same transaction. */
  const reading = <T>(
    accountId: string,
    vaultId: string,
    work: (client: PoolClient, lastSeq: number) => Promise<T>,
  ): Promise<T> =>
    withAccountTx(pool, accountId, async (client) => {
      // A shared lock keeps the vault from being replaced between this check and the read.
      const found = await client.query<{ last_seq: string }>(
        'SELECT last_seq FROM sync_vaults WHERE account_id = $1 AND id = $2 FOR SHARE',
        [accountId, vaultId],
      );
      const vault = found.rows[0];
      if (!vault) throw new VaultChangedError();
      return work(client, Number(vault.last_seq));
    });

  const insertItem = (
    client: PoolClient,
    accountId: string,
    seq: number,
    item: SyncItem,
  ): Promise<unknown> =>
    client.query('INSERT INTO sync_items (account_id, seq, doc, data) VALUES ($1, $2, $3, $4)', [
      accountId,
      seq,
      item.doc,
      item.data,
    ]);

  return {
    getVault: (accountId) =>
      withAccountTx(pool, accountId, async (client) => {
        const res = await client.query<{
          id: string;
          kdf: string;
          salt: Buffer;
          by_passphrase: Buffer;
          by_recovery: Buffer;
        }>(
          'SELECT id, kdf, salt, by_passphrase, by_recovery FROM sync_vaults WHERE account_id = $1',
          [accountId],
        );
        const row = res.rows[0];
        if (!row) return null;
        const { id, kdf, salt } = row;
        return { id, kdf, salt, byPassphrase: row.by_passphrase, byRecovery: row.by_recovery };
      }),
    putVault: (accountId, vault, replaces) =>
      withAccountTx(pool, accountId, async (client) => {
        if (replaces !== null) {
          const gone = await client.query(
            'DELETE FROM sync_vaults WHERE account_id = $1 AND id = $2',
            [accountId, replaces],
          );
          if (gone.rowCount !== 1) throw new VaultChangedError();
        }
        const made = await client.query(
          `INSERT INTO sync_vaults (account_id, id, kdf, salt, by_passphrase, by_recovery)
             VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
          [accountId, vault.id, vault.kdf, vault.salt, vault.byPassphrase, vault.byRecovery],
        );
        if (made.rowCount !== 1) throw new VaultChangedError();
      }),
    deleteVault: (accountId, vaultId) =>
      withAccountTx(pool, accountId, async (client) => {
        const gone = await client.query(
          'DELETE FROM sync_vaults WHERE account_id = $1 AND id = $2',
          [accountId, vaultId],
        );
        if (gone.rowCount !== 1) throw new VaultChangedError();
      }),
    readItems: (accountId, vaultId, after) =>
      reading(accountId, vaultId, async (client, lastSeq) => {
        // Sizes come first, so a page never loads more than it returns.
        const sizes = await client.query<{ seq: string; total: string }>(
          `SELECT seq, SUM(octet_length(data)) OVER (ORDER BY seq) AS total
             FROM (SELECT seq, data FROM sync_items WHERE account_id = $1 AND seq > $2
                   ORDER BY seq LIMIT $3) AS next ORDER BY seq`,
          [accountId, after, PAGE_ROWS],
        );
        const fits = sizes.rows.filter((r, i) => i === 0 || Number(r.total) <= PAGE_BYTES);
        const end = fits.at(-1);
        if (end === undefined) return { items: [], lastSeq };
        const res = await client.query<{ seq: string; doc: string; data: Buffer }>(
          `SELECT seq, doc, data FROM sync_items
             WHERE account_id = $1 AND seq > $2 AND seq <= $3 ORDER BY seq`,
          [accountId, after, end.seq],
        );
        return { items: res.rows.map((r) => ({ ...r, seq: Number(r.seq) })), lastSeq };
      }),
    appendItems: (accountId, vaultId, items) =>
      writing(accountId, vaultId, async (client, lastSeq) => {
        let seq = lastSeq;
        for (const item of items) {
          seq += 1;
          await insertItem(client, accountId, seq, item);
        }
        const res = await client.query<{ doc: string; n: string }>(
          `SELECT doc, COUNT(*) AS n FROM sync_items
             WHERE account_id = $1 AND doc = ANY($2) GROUP BY doc`,
          [accountId, [...new Set(items.map((i) => i.doc))]],
        );
        const counts = Object.fromEntries(res.rows.map((r) => [r.doc, Number(r.n)]));
        return {
          result: { first: lastSeq + 1, last: seq, counts },
          grew: sizeOf(items),
          lastSeq: seq,
        };
      }),
    putSnapshot: (accountId, vaultId, item, upTo) =>
      writing(accountId, vaultId, async (client, lastSeq) => {
        const freed = await client.query<{ size: string }>(
          `WITH gone AS (DELETE FROM sync_items WHERE account_id = $1 AND doc = $2 AND seq <= $3
                         RETURNING octet_length(data) AS size)
             SELECT COALESCE(SUM(size + $4), 0) AS size FROM gone`,
          [accountId, item.doc, Math.min(upTo, lastSeq), ROW_BYTES],
        );
        await insertItem(client, accountId, lastSeq + 1, item);
        return {
          result: undefined,
          grew: sizeOf([item]) - Number(freed.rows[0]?.size ?? 0),
          lastSeq: lastSeq + 1,
        };
      }),
    listFiles: (accountId, vaultId) =>
      reading(accountId, vaultId, async (client) => {
        const res = await client.query<{ tag: string }>(
          'SELECT tag FROM sync_files WHERE account_id = $1 ORDER BY tag',
          [accountId],
        );
        return res.rows.map((r) => r.tag);
      }),
    readFile: (accountId, vaultId, tag) =>
      reading(accountId, vaultId, async (client) => {
        const res = await client.query<{ data: Buffer }>(
          'SELECT data FROM sync_files WHERE account_id = $1 AND tag = $2',
          [accountId, tag],
        );
        return res.rows[0]?.data ?? null;
      }),
    putFile: (accountId, vaultId, tag, data) =>
      writing(accountId, vaultId, async (client) => {
        // A stored file never changes, so a request sent twice is already done.
        const made = await client.query(
          'INSERT INTO sync_files (account_id, tag, data) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
          [accountId, tag, data],
        );
        return { result: undefined, grew: made.rowCount === 1 ? data.length + ROW_BYTES : 0 };
      }),
    deleteFile: (accountId, vaultId, tag) =>
      writing(accountId, vaultId, async (client) => {
        const gone = await client.query<{ size: number }>(
          `DELETE FROM sync_files WHERE account_id = $1 AND tag = $2
             RETURNING octet_length(data) AS size`,
          [accountId, tag],
        );
        const [row] = gone.rows;
        return { result: undefined, grew: row === undefined ? 0 : -(row.size + ROW_BYTES) };
      }),
  };
}

interface MemoryVault {
  readonly vault: SyncVault;
  readonly items: readonly StoredSyncItem[];
  readonly files: ReadonlyMap<string, Buffer>;
  readonly lastSeq: number;
}

/** For tests and local runs without a database. */
export function createMemorySyncStore(quotaBytes: number): SyncStore {
  const vaults = new Map<string, MemoryVault>();
  const current = (accountId: string, vaultId: string): MemoryVault => {
    const found = vaults.get(accountId);
    if (found?.vault.id !== vaultId) throw new VaultChangedError();
    return found;
  };
  const save = (accountId: string, next: MemoryVault, grew: number): void => {
    const files = [...next.files.values()].reduce((sum, f) => sum + f.length + ROW_BYTES, 0);
    if (grew > 0 && sizeOf(next.items) + files > quotaBytes) throw new SyncFullError();
    vaults.set(accountId, next);
  };

  return {
    getVault: async (accountId) => vaults.get(accountId)?.vault ?? null,
    putVault: async (accountId, vault, replaces) => {
      if ((vaults.get(accountId)?.vault.id ?? null) !== replaces) throw new VaultChangedError();
      vaults.set(accountId, { vault, items: [], files: new Map(), lastSeq: 0 });
    },
    deleteVault: async (accountId, vaultId) => {
      current(accountId, vaultId);
      vaults.delete(accountId);
    },
    readItems: async (accountId, vaultId, after) => {
      const { items, lastSeq } = current(accountId, vaultId);
      return { items: pageOf(items.filter((i) => i.seq > after).slice(0, PAGE_ROWS)), lastSeq };
    },
    appendItems: async (accountId, vaultId, added) => {
      const v = current(accountId, vaultId);
      const items = [...v.items, ...added.map((i, n) => ({ ...i, seq: v.lastSeq + n + 1 }))];
      const lastSeq = v.lastSeq + added.length;
      save(accountId, { ...v, items, lastSeq }, sizeOf(added));
      const counts = Object.fromEntries(
        added.map(({ doc }) => [doc, items.filter((i) => i.doc === doc).length]),
      );
      return { first: v.lastSeq + 1, last: lastSeq, counts };
    },
    putSnapshot: async (accountId, vaultId, item, upTo) => {
      const v = current(accountId, vaultId);
      const kept = v.items.filter((i) => i.doc !== item.doc || i.seq > upTo);
      const lastSeq = v.lastSeq + 1;
      const items = [...kept, { ...item, seq: lastSeq }];
      save(accountId, { ...v, items, lastSeq }, sizeOf(items) - sizeOf(v.items));
    },
    listFiles: async (accountId, vaultId) => [...current(accountId, vaultId).files.keys()].sort(),
    readFile: async (accountId, vaultId, tag) => current(accountId, vaultId).files.get(tag) ?? null,
    putFile: async (accountId, vaultId, tag, data) => {
      const v = current(accountId, vaultId);
      if (v.files.has(tag)) return;
      save(accountId, { ...v, files: new Map([...v.files, [tag, data]]) }, data.length);
    },
    deleteFile: async (accountId, vaultId, tag) => {
      const v = current(accountId, vaultId);
      const files = new Map([...v.files].filter(([key]) => key !== tag));
      save(accountId, { ...v, files }, 0);
    },
  };
}
