import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from './migrate.js';
import { createDbPool, withAccountTx } from './pool.js';
import {
  createMemorySyncStore,
  createPostgresSyncStore,
  ROW_BYTES,
  SyncFullError,
  type SyncStore,
  type SyncVault,
  VaultChangedError,
} from './sync-store.js';

const QUOTA = 20 * 1024 * 1024;
const tag = (n: number): string => n.toString(16).padStart(64, '0');
const vaultOf = (id = randomUUID()): SyncVault => ({
  id,
  kdf: 'test',
  salt: Buffer.from('salt'),
  byPassphrase: Buffer.from('p'),
  byRecovery: Buffer.from('r'),
});
const item = (doc: number, text: string | Buffer) => ({
  doc: tag(doc),
  data: typeof text === 'string' ? Buffer.from(text) : text,
});

/** The same rules for both stores. `account` makes an account to store under. */
const rules = (open: () => SyncStore, account: () => Promise<string>): void => {
  const started = async () => {
    const [store, a, vault] = [open(), await account(), vaultOf()];
    await store.putVault(a, vault, null);
    const all = async (after = 0) =>
      (await store.readItems(a, vault.id, after)).items.map((i) => [i.seq, String(i.data)]);
    return { store, a, vault, v: vault.id, all };
  };

  it('keeps one vault, and replaces it only by name, with everything in it', async () => {
    const { store, a, vault, v } = await started();
    expect(await store.getVault(a)).toEqual(vault);
    await expect(store.putVault(a, vaultOf(), null)).rejects.toThrow(VaultChangedError);
    await expect(store.putVault(a, vaultOf(), randomUUID())).rejects.toThrow(VaultChangedError);
    await store.appendItems(a, v, [item(1, 'old')]);
    await store.putFile(a, v, tag(9), Buffer.from('file'));
    const next = vaultOf();
    await store.putVault(a, next, v);
    expect(await store.readItems(a, next.id, 0)).toEqual({ items: [], lastSeq: 0 });
    expect(await store.listFiles(a, next.id)).toEqual([]);
    for (const stale of [
      () => store.readItems(a, v, 0),
      () => store.appendItems(a, v, [item(1, 'late')]),
      () => store.putSnapshot(a, v, item(1, 'late'), 1),
      () => store.putFile(a, v, tag(9), Buffer.from('late')),
      () => store.deleteFile(a, v, tag(9)),
      () => store.deleteVault(a, v),
    ]) {
      await expect(stale()).rejects.toThrow(VaultChangedError);
    }
    await store.deleteVault(a, next.id);
    expect(await store.getVault(a)).toBeNull();
  });

  it('numbers changes in order, also when devices write at the same moment', async () => {
    const { store, a, v, all } = await started();
    const done = await Promise.all(
      Array.from({ length: 8 }, (_, n) =>
        store.appendItems(a, v, [item(n, `a${n}`), item(n, 'b')]),
      ),
    );
    expect(done.map((d) => d.first).sort((x, y) => x - y)).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);
    expect(done.every((d) => d.last === d.first + 1)).toBe(true);
    expect((await all()).map(([seq]) => seq)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(await all(15)).toEqual([[16, 'b']]);
    expect((await store.appendItems(a, v, [item(0, 'c')])).counts).toEqual({ [tag(0)]: 3 });
  });

  it('replaces only the changes a snapshot covers', async () => {
    const { store, a, v, all } = await started();
    await store.appendItems(a, v, [item(1, 'one'), item(2, 'other'), item(1, 'two')]);
    await store.appendItems(a, v, [item(1, 'unseen')]);
    await store.putSnapshot(a, v, item(1, 'whole'), 3);
    expect(await all()).toEqual([
      [2, 'other'],
      [4, 'unseen'],
      [5, 'whole'],
    ]);
  });

  it('returns long histories in pages, and one oversized change alone', async () => {
    const { store, a, v } = await started();
    const big = (mb: number) => randomBytes(mb * 1024 * 1024);
    await store.appendItems(a, v, [
      item(1, big(3)),
      item(1, big(3)),
      item(1, big(6)),
      item(2, 'x'),
    ]);
    const sizes: number[] = [];
    let after = 0;
    for (;;) {
      const page = await store.readItems(a, v, after);
      const last = page.items.at(-1);
      if (last === undefined) break;
      sizes.push(page.items.length);
      after = last.seq;
    }
    expect(sizes).toEqual([1, 1, 1, 1]);
  });

  it('counts space, and refuses what does not fit without keeping any of it', async () => {
    const { store, a, v } = await started();
    const ten = Buffer.alloc(10 * 1024 * 1024);
    await store.putFile(a, v, tag(1), ten);
    await store.putFile(a, v, tag(1), ten); // Sent twice, stored and counted once.
    await store.appendItems(a, v, [item(1, Buffer.alloc(8 * 1024 * 1024))]);
    await expect(store.putFile(a, v, tag(2), ten)).rejects.toThrow(SyncFullError);
    expect(await store.listFiles(a, v)).toEqual([tag(1)]);
    // Merging frees space, so it must work when the account is nearly full.
    await store.putSnapshot(a, v, item(1, 'small'), 1);
    await store.putFile(a, v, tag(2), Buffer.alloc(9 * 1024 * 1024));
    await store.deleteFile(a, v, tag(1));
    await store.deleteFile(a, v, tag(1));
    expect(await store.readFile(a, v, tag(1))).toBeNull();
    await store.putFile(a, v, tag(3), ten);
  });

  it('counts every row, so many tiny ones fill the space too', async () => {
    const { store, a, v } = await started();
    await store.putFile(a, v, tag(1), Buffer.alloc(QUOTA - 100 * ROW_BYTES));
    const tiny = Array.from({ length: 90 }, () => item(1, 'x'));
    await store.appendItems(a, v, tiny);
    await expect(store.appendItems(a, v, tiny)).rejects.toThrow(SyncFullError);
    await store.putSnapshot(a, v, item(1, 'x'), 90);
    await store.appendItems(a, v, tiny);
  });

  it('keeps accounts apart', async () => {
    const { store, a, v } = await started();
    const b = await account();
    await store.appendItems(a, v, [item(1, 'mine')]);
    expect(await store.getVault(b)).toBeNull();
    await expect(store.readItems(b, v, 0)).rejects.toThrow(VaultChangedError);
    await expect(store.deleteVault(b, v)).rejects.toThrow(VaultChangedError);
  });
};

describe('sync store in memory', () => {
  const store = createMemorySyncStore(QUOTA);
  rules(
    () => store,
    async () => randomUUID(),
  );
});

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];

describe.skipIf(!MIGRATE_URL || !APP_URL)('sync store in PostgreSQL', () => {
  const migrator = createDbPool(MIGRATE_URL ?? '');
  const app = createDbPool(APP_URL ?? '');
  const made: string[] = [];
  const account = async (): Promise<string> => {
    const id = `acct_sync_${randomBytes(6).toString('hex')}`;
    made.push(id);
    await withAccountTx(app, id, (c) =>
      c.query(
        'INSERT INTO accounts (id, email, display_name, wrapped_dek) VALUES ($1, $2, $3, $4)',
        [id, `${id}@example.test`, 'Test', randomBytes(48)],
      ),
    );
    return id;
  };
  const remove = (id: string) =>
    withAccountTx(app, id, (c) => c.query('DELETE FROM accounts WHERE id = $1', [id]));
  beforeAll(async () => {
    await runMigrations(migrator);
  });
  afterAll(async () => {
    for (const id of made) await remove(id);
    await app.end();
    await migrator.end();
  });

  const store = createPostgresSyncStore(app, QUOTA);
  rules(() => store, account);

  it('is closed to other accounts at the database, and goes with its account', async () => {
    const [a, b, vault] = [await account(), await account(), vaultOf()];
    await store.putVault(a, vault, null);
    await store.appendItems(a, vault.id, [item(1, 'x')]);
    await store.putFile(a, vault.id, tag(1), Buffer.from('f'));
    const count = (scope: string) =>
      withAccountTx(app, scope, async (c) => {
        const res = await c.query<{ n: string }>(
          `SELECT (SELECT COUNT(*) FROM sync_vaults) + (SELECT COUNT(*) FROM sync_items)
             + (SELECT COUNT(*) FROM sync_files) AS n`,
        );
        return Number(res.rows[0]?.n);
      });
    expect(await count(a)).toBe(3);
    expect(await count(b)).toBe(0);
    await expect(
      withAccountTx(app, b, (c) =>
        c.query('INSERT INTO sync_items (account_id, seq, doc, data) VALUES ($1, 9, $2, $3)', [
          a,
          tag(1),
          Buffer.from('forged'),
        ]),
      ),
    ).rejects.toThrow(/row-level security/i);
    await remove(a);
    expect(await count(a)).toBe(0);
  });
});
