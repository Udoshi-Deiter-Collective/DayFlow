import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Db, openNodeDb } from '../db.js';
import { MIGRATIONS, type Migration } from '../migrations/list.js';
import { MigrationError, migrate } from '../migrations/run.js';

const tempPath = (): string => join(tmpdir(), `wh-mig-${randomBytes(8).toString('hex')}.db`);

/**
 * Compare two SQLite images for logical byte-identity, masking the three volatile header counters
 * SQLite bumps on any write/reopen regardless of logical content:
 *   - file change counter   (header bytes 24..27)
 *   - schema cookie          (header bytes 40..43) — increments on every schema change, incl. a
 *     CREATE-then-ROLLBACK, so it differs after a failed migration even though the schema matched
 *   - version-valid-for      (header bytes 92..95)
 * Every data page and every other header field must match exactly — this is the SIG-04 proof that
 * the rollback reloaded the real pre-migration image, not a soft snapshot.
 */
const sameImage = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  const volatile = new Set<number>();
  for (const [start, end] of [
    [24, 28],
    [40, 44],
    [92, 96],
  ] as const) {
    for (let i = start; i < end; i++) {
      volatile.add(i);
    }
  }
  for (let i = 0; i < a.length; i++) {
    if (volatile.has(i)) {
      continue;
    }
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
};

const tableNames = (db: Db): string[] =>
  db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`)
    .all()
    .map((r) => String(r['name']));

const indexNames = (db: Db): string[] =>
  db
    .prepare(`SELECT name FROM sqlite_master WHERE type='index' ORDER BY name`)
    .all()
    .map((r) => String(r['name']));

describe('migration round-trip', () => {
  it('migrates a fresh DB from user_version 0 to the latest version with all tables, indexes and columns present', async () => {
    const db = openNodeDb();
    expect(db.pragma('user_version')).toBe(0);

    const applied = await migrate(db, MIGRATIONS);
    expect(applied).toBe(3);
    expect(db.pragma('user_version')).toBe(3);

    const tables = tableNames(db);
    expect(tables).toContain('signal');
    expect(tables).toContain('source');
    expect(tables).toContain('metric_sample');
    expect(tables).toContain('baseline');

    const indexes = indexNames(db);
    expect(indexes).toContain('signal_upstream_uq');
    expect(indexes).toContain('signal_window_ix');
    expect(indexes).toContain('signal_arrival_ix');
    expect(indexes).toContain('signal_expiry_ix');

    // v2 (WR-10): the envelope's ttlSeconds is persisted, not collapsed into expires_at.
    const signalColumns = db
      .prepare(`SELECT name FROM pragma_table_info('signal')`)
      .all()
      .map((r) => String(r['name']));
    expect(signalColumns).toContain('ttl_seconds');

    // v3 (TUNE-01): the six additive user-tuning tables are all present.
    for (const t of [
      'tuning_profile',
      'tuning_ledger',
      'tuning_proposal',
      'muted_topic',
      'action_recipe',
      'attention_session',
    ]) {
      expect(tables).toContain(t);
    }
    // tuning_ledger carries the append-only revert back-reference column.
    const ledgerColumns = db
      .prepare(`SELECT name FROM pragma_table_info('tuning_ledger')`)
      .all()
      .map((r) => String(r['name']));
    expect(ledgerColumns).toContain('reverted_by_entry_id');
    db.close();
  });

  it('is a no-op when already at the target version', async () => {
    const db = openNodeDb();
    await migrate(db, MIGRATIONS);
    await expect(migrate(db, MIGRATIONS)).resolves.toBe(3);
    expect(db.pragma('user_version')).toBe(3);
    db.close();
  });
});

describe('migration rollback (SIG-04)', () => {
  it('rolls a forced-failure migration back to the pre-migration image byte-for-byte', async () => {
    // Open in a file so importDb can reload the backup image.
    const path = tempPath();
    const db = openNodeDb(path);
    // Apply the shipped migrations first (through real v3) so there is genuine pre-migration state:
    // a source row AND the six v3 tuning tables, all of which must survive the rolled-back failure.
    await migrate(db, MIGRATIONS);
    db.prepare(`INSERT INTO source (id, connector, created_at) VALUES ('s1', 'test', 0)`).run();
    const preImage = db.exportFile();
    const preVersion = db.pragma('user_version');
    expect(preVersion).toBe(3);

    // A next-version (v4) migration that creates a table then throws — must leave NO partial schema.
    const failing: Migration[] = [
      {
        version: 4,
        up: (d) => {
          d.exec('CREATE TABLE partial_table (x INTEGER)');
          throw new Error('boom');
        },
      },
    ];

    await expect(migrate(db, [...MIGRATIONS, ...failing])).rejects.toThrowError(MigrationError);

    // Post-rollback: user_version unchanged at v3, the partial table is gone, the v3 tuning tables
    // and the pre-migration row are intact, and the image matches the backup bytes exactly (SIG-04).
    expect(db.pragma('user_version')).toBe(3);
    expect(tableNames(db)).not.toContain('partial_table');
    expect(tableNames(db)).toContain('tuning_ledger');
    const row = db.prepare(`SELECT id FROM source WHERE id = 's1'`).get();
    expect(row?.['id']).toBe('s1');

    const postImage = db.exportFile();
    expect(sameImage(postImage, preImage)).toBe(true);
    db.close();
  });

  it('MigrationError names the version rolled back to and the failed version', async () => {
    const path = tempPath();
    const db = openNodeDb(path);
    await migrate(db, MIGRATIONS);
    const failing: Migration[] = [
      {
        version: 4,
        up: () => {
          throw new Error('boom');
        },
      },
    ];
    try {
      await migrate(db, [...MIGRATIONS, ...failing]);
      expect.unreachable('migrate should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(MigrationError);
      const me = err as MigrationError;
      expect(me.rolledBackTo).toBe(3);
      expect(me.failedVersion).toBe(4);
    }
    db.close();
  });
});
