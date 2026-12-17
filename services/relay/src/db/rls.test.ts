import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runMigrations } from './migrate.js';
import { createDbPool, withAccountTx } from './pool.js';

const MIGRATION_001 = readFileSync(
  fileURLToPath(new URL('./migrations/001_auth_and_users.sql', import.meta.url)),
  'utf8',
);

const TENANT_TABLES = [
  'accounts',
  'auth_identities',
  'passkey_credentials',
  'totp_factors',
  'devices',
  'refresh_sessions',
  'account_preferences',
  'audit_events',
] as const;

describe('001_auth_and_users.sql invariants', () => {
  it('enables and forces RLS with both USING and WITH CHECK on all 8 tenant tables', () => {
    for (const table of TENANT_TABLES) {
      expect(MIGRATION_001).toMatch(
        new RegExp(`ALTER TABLE ${table}\\s+ENABLE ROW LEVEL SECURITY;`),
      );
      expect(MIGRATION_001).toMatch(
        new RegExp(`ALTER TABLE ${table}\\s+FORCE ROW LEVEL SECURITY;`),
      );
    }
    const withCheckCount = MIGRATION_001.match(/WITH CHECK \(/g)?.length ?? 0;
    expect(withCheckCount).toBe(TENANT_TABLES.length);
  });

  it('pins search_path on every SECURITY DEFINER pre-auth lookup helper and creates zero signal history tables (ADR-0008)', () => {
    const definerCount = MIGRATION_001.match(/^\s*SECURITY DEFINER\s*$/gm)?.length ?? 0;
    const pinnedCount =
      MIGRATION_001.match(/^\s*SET search_path = public, pg_temp\s*$/gm)?.length ?? 0;
    expect(definerCount).toBe(4);
    expect(pinnedCount).toBe(definerCount);
    expect(MIGRATION_001).not.toMatch(/CREATE TABLE[^;]*\bsignal\b/i);
    // Reserved M2 ADR-0007 E2EE columns present
    expect(MIGRATION_001).toContain('e2ee_enabled');
    expect(MIGRATION_001).toContain('e2ee_public_key');
    expect(MIGRATION_001).toContain('sync_blob_v2');
  });
});

// Live Postgres 17 RLS & non-DDL enforcement test — runs automatically when Postgres env URLs are supplied.
const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];

describe.skipIf(!MIGRATE_URL || !APP_URL)('live Postgres 17 RLS tenant isolation', () => {
  it('enforces tenant isolation and blocks DDL on widgethub_app', async () => {
    const migratorPool = createDbPool(MIGRATE_URL ?? '');
    const appPool = createDbPool(APP_URL ?? '');
    const suffix = randomBytes(4).toString('hex');
    const acctA = `acct_rls_a_${suffix}`;
    const acctB = `acct_rls_b_${suffix}`;
    const dek = randomBytes(48);

    try {
      // Idempotent migrations
      await runMigrations(migratorPool);
      const second = await runMigrations(migratorPool);
      expect(second.applied).toEqual([]);
      expect(second.skipped).toContain('001_auth_and_users.sql');

      // Seed Account A and Account B under their own RLS contexts
      await withAccountTx(appPool, acctA, async (c) => {
        await c.query(
          'INSERT INTO accounts (id, email, display_name, wrapped_dek) VALUES ($1, $2, $3, $4)',
          [acctA, `${acctA}@example.test`, 'Alice', dek],
        );
        await c.query('INSERT INTO account_preferences (account_id, city) VALUES ($1, $2)', [
          acctA,
          'nyc',
        ]);
      });

      await withAccountTx(appPool, acctB, async (c) => {
        await c.query(
          'INSERT INTO accounts (id, email, display_name, wrapped_dek) VALUES ($1, $2, $3, $4)',
          [acctB, `${acctB}@example.test`, 'Bob', dek],
        );
        await c.query('INSERT INTO account_preferences (account_id, city) VALUES ($1, $2)', [
          acctB,
          'chicago',
        ]);
      });

      // 1. Account A cannot read Account B's rows even with an explicit WHERE for Account B
      await withAccountTx(appPool, acctA, async (c) => {
        const res = await c.query('SELECT id FROM accounts WHERE id = $1', [acctB]);
        expect(res.rows).toEqual([]);
        const prefs = await c.query('SELECT account_id FROM account_preferences');
        expect(prefs.rows).toEqual([{ account_id: acctA }]);
      });

      // 2. Account A cannot insert or mutate a row claiming Account B's id
      await expect(
        withAccountTx(appPool, acctA, async (c) => {
          await c.query(
            'INSERT INTO devices (id, account_id, label, approval_status) VALUES ($1, $2, $3, $4)',
            [`dev_${suffix}`, acctB, 'Cross-tenant probe', 'approved'],
          );
        }),
      ).rejects.toThrow(/row-level security/i);

      // 3. Unscoped query (no app.current_account_id) returns zero rows
      const unscoped = await appPool.query('SELECT id FROM accounts');
      expect(unscoped.rows).toEqual([]);

      // 4. Runtime role cannot execute DDL (PRD §17.2)
      await expect(appPool.query('CREATE TABLE should_fail_ddl (id INT)')).rejects.toThrow();
    } finally {
      // Clean up test rows under their own RLS contexts
      await withAccountTx(appPool, acctA, (c) =>
        c.query('DELETE FROM accounts WHERE id = $1', [acctA]),
      ).catch(() => {});
      await withAccountTx(appPool, acctB, (c) =>
        c.query('DELETE FROM accounts WHERE id = $1', [acctB]),
      ).catch(() => {});
      await appPool.end();
      await migratorPool.end();
    }
  });
});
