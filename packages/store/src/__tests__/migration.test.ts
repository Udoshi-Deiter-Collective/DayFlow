import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Db, openNodeDb } from '../db.js';
import { MIGRATIONS, type Migration } from '../migrations/list.js';
import { MigrationError, migrate } from '../migrations/run.js';

/** The shipped migrations up to and including v3 — the pre-v4 store image. */
const V3_MIGRATIONS: readonly Migration[] = MIGRATIONS.filter((m) => m.version <= 3);

const tempPath = (): string => join(tmpdir(), `df-mig-${randomBytes(8).toString('hex')}.db`);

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
    expect(applied).toBe(4);
    expect(db.pragma('user_version')).toBe(4);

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

    // v4 (BOARD-05/06): the board action ledger, interaction events, and scoped key-value table.
    for (const t of ['board_action_ledger', 'interaction_event', 'app_kv']) {
      expect(tables).toContain(t);
    }
    expect(indexes).toContain('idx_board_ledger_scope_created');
    expect(indexes).toContain('idx_interaction_scope_at');
    const boardLedgerColumns = db
      .prepare(`SELECT name FROM pragma_table_info('board_action_ledger')`)
      .all()
      .map((r) => String(r['name']));
    expect(boardLedgerColumns).toContain('reverted_by_entry_id');
    expect(boardLedgerColumns).toContain('scope');
    db.close();
  });

  it('migrates a v3 DB with tuning rows to v4 with those rows intact', async () => {
    const db = openNodeDb();
    await migrate(db, V3_MIGRATIONS);
    expect(db.pragma('user_version')).toBe(3);
    db.prepare(
      `INSERT INTO tuning_ledger (id, created_at, actor, reason, diffs)
         VALUES ('L1', '2026-12-15T12:00:00.000Z', 'user', 'calmer mornings', '[]')`,
    ).run();
    db.prepare(
      `INSERT INTO muted_topic (topic, scope, created_at, expires_at)
         VALUES ('sports', 'guest', '2026-12-15T12:00:00.000Z', NULL)`,
    ).run();

    await expect(migrate(db, MIGRATIONS)).resolves.toBe(4);
    expect(db.pragma('user_version')).toBe(4);
    const ledger = db.prepare(`SELECT id, reason FROM tuning_ledger`).all();
    expect(ledger).toEqual([{ id: 'L1', reason: 'calmer mornings' }]);
    const muted = db.prepare(`SELECT topic, scope FROM muted_topic`).all();
    expect(muted).toEqual([{ topic: 'sports', scope: 'guest' }]);
    expect(tableNames(db)).toContain('board_action_ledger');
    db.close();
  });

  it('is a no-op when already at the target version', async () => {
    const db = openNodeDb();
    await migrate(db, MIGRATIONS);
    await expect(migrate(db, MIGRATIONS)).resolves.toBe(4);
    expect(db.pragma('user_version')).toBe(4);
    db.close();
  });
});

describe('migration rollback (SIG-04)', () => {
  it('rolls a forced-failure migration back to the pre-migration image byte-for-byte', async () => {
    // Open in a file so importDb can reload the backup image.
    const path = tempPath();
    const db = openNodeDb(path);
    // Apply the shipped migrations first (through real v4) so there is genuine pre-migration state:
    // a source row, the six v3 tuning tables and the v4 board tables, all of which must survive the
    // rolled-back failure.
    await migrate(db, MIGRATIONS);
    db.prepare(`INSERT INTO source (id, connector, created_at) VALUES ('s1', 'test', 0)`).run();
    const preImage = db.exportFile();
    const preVersion = db.pragma('user_version');
    expect(preVersion).toBe(4);

    // A next-version (v5) migration that creates a table then throws — must leave NO partial schema.
    const failing: Migration[] = [
      {
        version: 5,
        up: (d) => {
          d.exec('CREATE TABLE partial_table (x INTEGER)');
          throw new Error('boom');
        },
      },
    ];

    await expect(migrate(db, [...MIGRATIONS, ...failing])).rejects.toThrowError(MigrationError);

    // Post-rollback: user_version unchanged at v4, the partial table is gone, the v3/v4 tables and
    // the pre-migration row are intact, and the image matches the backup bytes exactly (SIG-04).
    expect(db.pragma('user_version')).toBe(4);
    expect(tableNames(db)).not.toContain('partial_table');
    expect(tableNames(db)).toContain('tuning_ledger');
    expect(tableNames(db)).toContain('board_action_ledger');
    const row = db.prepare(`SELECT id FROM source WHERE id = 's1'`).get();
    expect(row?.['id']).toBe('s1');

    const postImage = db.exportFile();
    expect(sameImage(postImage, preImage)).toBe(true);
    db.close();
  });

  it('rolls a forced v4 failure back to the v3 image byte-for-byte (v4 rollback)', async () => {
    const path = tempPath();
    const db = openNodeDb(path);
    await migrate(db, V3_MIGRATIONS);
    db.prepare(`INSERT INTO source (id, connector, created_at) VALUES ('s1', 'test', 0)`).run();
    db.prepare(
      `INSERT INTO tuning_ledger (id, created_at, actor, reason, diffs)
         VALUES ('L1', '2026-12-15T12:00:00.000Z', 'user', 'calmer mornings', '[]')`,
    ).run();
    const preImage = db.exportFile();
    expect(db.pragma('user_version')).toBe(3);

    // The REAL v4 DDL runs, then the migration throws — none of the v4 tables may survive.
    const shippedV4 = MIGRATIONS.find((m) => m.version === 4);
    if (!shippedV4) {
      throw new Error('v4 migration missing');
    }
    const failingV4: Migration = {
      version: 4,
      up: (d) => {
        shippedV4.up(d);
        throw new Error('boom');
      },
    };

    await expect(migrate(db, [...V3_MIGRATIONS, failingV4])).rejects.toThrowError(MigrationError);

    expect(db.pragma('user_version')).toBe(3);
    const tables = tableNames(db);
    for (const t of ['board_action_ledger', 'interaction_event', 'app_kv']) {
      expect(tables).not.toContain(t);
    }
    expect(db.prepare(`SELECT reason FROM tuning_ledger WHERE id = 'L1'`).get()?.['reason']).toBe(
      'calmer mornings',
    );
    expect(sameImage(db.exportFile(), preImage)).toBe(true);
    db.close();
  });

  it('MigrationError names the version rolled back to and the failed version', async () => {
    const path = tempPath();
    const db = openNodeDb(path);
    await migrate(db, MIGRATIONS);
    const failing: Migration[] = [
      {
        version: 5,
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
      expect(me.rolledBackTo).toBe(4);
      expect(me.failedVersion).toBe(5);
    }
    db.close();
  });
});
