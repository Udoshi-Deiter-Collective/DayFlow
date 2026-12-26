import { randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { createDbPool } from '../db/pool.js';
import { createPostgresRepository, type RelayRepository } from '../db/repository.js';
import { DEFAULT_SAFETY } from './config.js';
import { newMatrixIdentifiers } from './identifiers.js';
import { createPostgresResetStore } from './postgres-reset-store.js';
import { createPostgresSafetyStore } from './postgres-safety-store.js';
import { createPostgresMessengerStore } from './postgres-store.js';
import { createPostgresReportStore } from './report-store.js';
import type { MessengerStore } from './store.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];
const MIGRATIONS = fileURLToPath(new URL('../db/migrations', import.meta.url));
const FILE = '007_messenger.sql';
const CONTACTS_FILE = '008_messenger_contacts.sql';
const REPORTS_FILE = '009_messenger_reports.sql';
const NAMES_FILE = '013_messenger_names.sql';
/** Numbered below 013, and written after it. */
const RESET_FILES = [
  '010_messenger_identity_reset.sql',
  '011_messenger_restart_marks.sql',
  '012_messenger_reset_waits.sql',
];
const DAY = 86_400_000;
const TABLES = ['accounts', 'devices', 'refresh_sessions'];

const inDatabase = (url: string, name: string): string => {
  const changed = new URL(url);
  changed.pathname = `/${name}`;
  return changed.href;
};

/** A database as a relay without the messenger leaves it, upgraded with 007. */
describe.skipIf(!MIGRATE_URL || !APP_URL)('007 on a database in use', () => {
  const name = `upgrade_${randomBytes(6).toString('hex')}`;
  const before = mkdtempSync(path.join(tmpdir(), 'dayflow-migrations-'));
  let server: Pool;
  let owner: Pool;
  let app: Pool;
  let repo: RelayRepository;
  let store: MessengerStore;

  const addDevice = (id: string, approvalStatus: 'approved' | 'pending') =>
    repo.createDevice('acct_1', {
      id,
      label: id,
      platform: 'web',
      approvalStatus,
      approvedAt: null,
    });
  const addSession = (id: string, deviceId: string, days: number) =>
    repo.createRefreshSession('acct_1', {
      id: `ses_${id}`,
      familyId: `fam_${id}`,
      deviceId,
      tokenHash: `hash_${id}`,
      expiresAt: new Date(Date.now() + days * DAY),
    });
  const open = async (deviceId: string, family: string) =>
    store.openDevice('acct_1', deviceId, family, newMatrixIdentifiers(), null);
  const contents = () =>
    Promise.all(
      TABLES.map(async (table) => (await owner.query(`SELECT * FROM ${table} ORDER BY id`)).rows),
    );
  const messengerObjects = async (): Promise<number> => {
    const res = await owner.query(
      `SELECT relname FROM pg_class WHERE relname LIKE 'matrix\\_%'
       UNION ALL SELECT proname FROM pg_proc WHERE proname LIKE 'messenger\\_%'
       UNION ALL SELECT tgname FROM pg_trigger WHERE tgname LIKE 'messenger\\_%'`,
    );
    return res.rows.length;
  };

  beforeAll(async () => {
    for (const file of readdirSync(MIGRATIONS).filter((f) => f < FILE)) {
      cpSync(path.join(MIGRATIONS, file), path.join(before, file));
    }
    server = createDbPool(MIGRATE_URL ?? '');
    await server.query(`CREATE DATABASE ${name}`);
    owner = createDbPool(inDatabase(MIGRATE_URL ?? '', name));
    app = createDbPool(inDatabase(APP_URL ?? '', name));
    repo = createPostgresRepository(app);
    store = createPostgresMessengerStore(app);
    expect((await runMigrations(owner, before)).applied).toHaveLength(6);
    cpSync(path.join(MIGRATIONS, FILE), path.join(before, FILE));

    await repo.createAccount({
      id: 'acct_1',
      email: 'person@example.test',
      displayName: 'Person',
      emailVerifiedAt: null,
      wrappedDek: randomBytes(48),
    });
    for (const id of ['dev_live', 'dev_expired', 'dev_out', 'dev_gone']) {
      await addDevice(id, 'approved');
    }
    await addDevice('dev_pending', 'pending');
    await addSession('live', 'dev_live', 1);
    await addSession('old', 'dev_live', -1);
    await addSession('expired', 'dev_expired', -1);
    await addSession('out', 'dev_out', 1);
    await repo.revokeRefreshFamily('acct_1', 'fam_out', false);
    await addSession('gone', 'dev_gone', 1);
    await repo.revokeDevice('acct_1', 'dev_gone');
    await addSession('pending', 'dev_pending', 1);
  });
  afterAll(async () => {
    await Promise.all([owner.end(), app.end()]);
    // `end()` returns while its connections are still closing. Postgres waits up to 5 seconds for
    // them. With FORCE it would end them itself, and a client reports that as an error of its own.
    await server.query(`DROP DATABASE ${name}`);
    await server.end();
    rmSync(before, { recursive: true });
  });

  it('gives up when a table stays locked, and leaves nothing behind', async () => {
    const other = await app.connect();
    try {
      await other.query('BEGIN');
      await other.query('LOCK TABLE refresh_sessions IN ROW EXCLUSIVE MODE');
      const since = performance.now();
      await expect(runMigrations(owner, before)).rejects.toMatchObject({ code: '55P03' });
      expect(performance.now() - since).toBeLessThan(10_000);
      expect(await messengerObjects()).toBe(0);
      expect((await owner.query('SHOW lock_timeout')).rows).toEqual([{ lock_timeout: '0' }]);
    } finally {
      await other.query('ROLLBACK');
      other.release();
    }
  });

  it('applies on the second try and changes no existing row', async () => {
    const rows = await contents();
    expect(rows.map((r) => r.length)).toEqual([1, 5, 6]);
    expect((await runMigrations(owner, before)).applied).toEqual([FILE]);
    expect(await contents()).toEqual(rows);
    expect((await runMigrations(owner, before)).applied).toEqual([]);
    // The file itself can also run twice.
    await owner.query(readFileSync(path.join(MIGRATIONS, FILE), 'utf8'));
    expect(await contents()).toEqual(rows);
  });

  it('judges the old sign-ins correctly', async () => {
    const kinds = [
      await open('dev_live', 'fam_old'),
      await open('dev_expired', 'fam_expired'),
      await open('dev_out', 'fam_out'),
      await open('dev_gone', 'fam_gone'),
      await open('dev_pending', 'fam_pending'),
      await open('dev_live', 'fam_live'),
    ].map((r) => r.kind);
    expect(kinds).toEqual([...Array(5).fill('ineligible'), 'opened']);
  });

  it('ends a session when a sign-in from before the upgrade expires', async () => {
    expect(await store.endExpired(10)).toBe(1);
    expect(await store.claimDue(10, 0)).toEqual([]);
    await owner.query("UPDATE refresh_sessions SET expires_at = NOW() WHERE id = 'ses_live'");
    await owner.query('UPDATE matrix_devices SET expiry_check_at = NOW()');
    expect(await store.endExpired(10)).toBe(1);
    expect(await store.claimDue(10, 0)).toHaveLength(1);
  });

  it('ends a session when a sign-in from before the upgrade is revoked', async () => {
    await repo.approveDevice('acct_1', 'dev_pending', null);
    const opened = await open('dev_pending', 'fam_pending');
    if (opened.kind !== 'opened') throw new Error(opened.kind);
    await repo.revokeDevice('acct_1', 'dev_pending');
    const queued = await store.claimDue(10, 0);
    expect(queued.map((r) => r.matrixDeviceId)).toContain(opened.device.matrixDeviceId);
  });

  it('then takes 008: gives up when a table stays locked, or changes no existing row', async () => {
    const all = async () => ({
      rows: await contents(),
      sessions: (await owner.query('SELECT * FROM matrix_devices ORDER BY device_id')).rows,
      names: (await owner.query('SELECT * FROM matrix_identities')).rows,
    });
    const old = await all();
    expect(old.names).toHaveLength(1);
    cpSync(path.join(MIGRATIONS, CONTACTS_FILE), path.join(before, CONTACTS_FILE));
    const other = await app.connect();
    try {
      await other.query('BEGIN');
      await other.query("UPDATE accounts SET updated_at = updated_at WHERE id = 'nobody'");
      await expect(runMigrations(owner, before)).rejects.toMatchObject({ code: '55P03' });
    } finally {
      await other.query('ROLLBACK');
      other.release();
    }
    expect((await owner.query("SELECT to_regclass('messaging_profiles') AS found")).rows).toEqual([
      { found: null },
    ]);

    expect((await runMigrations(owner, before)).applied).toEqual([CONTACTS_FILE]);
    await owner.query(readFileSync(path.join(MIGRATIONS, CONTACTS_FILE), 'utf8'));
    expect(await all()).toEqual(old);
  });

  it('then takes 009 while the other tables are in use, and changes no existing row', async () => {
    const safety = createPostgresSafetyStore(app, DEFAULT_SAFETY);
    await safety.setProfile('acct_1', { ageBand: '18+', displayName: 'Person' });
    await safety.createInvite('acct_1', 'link', 'hmac');
    /** Every table but the two new ones and the list of migrations. */
    const everything = async (): Promise<Record<string, unknown>> => {
      const tables = await owner.query<{ name: string }>(
        `SELECT tablename AS name FROM pg_tables
         WHERE schemaname = 'public' AND tablename <> 'schema_migrations'
           AND tablename NOT LIKE 'messenger\\_report%' ORDER BY 1`,
      );
      const rows = await Promise.all(
        tables.rows.map(async ({ name: table }) => [
          table,
          (await owner.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY 1`)).rows,
        ]),
      );
      return Object.fromEntries(rows);
    };
    const old = await everything();
    expect(old['messaging_profiles']).toHaveLength(1);
    expect(old['messenger_invites']).toHaveLength(1);

    // Only these two: this is the database of a relay that was deployed before 010 was written.
    for (const file of [REPORTS_FILE, NAMES_FILE]) {
      cpSync(path.join(MIGRATIONS, file), path.join(before, file));
    }
    const other = await app.connect();
    try {
      await other.query('BEGIN');
      await other.query("UPDATE accounts SET updated_at = updated_at WHERE id = 'acct_1'");
      expect((await runMigrations(owner, before)).applied).toEqual([REPORTS_FILE, NAMES_FILE]);
    } finally {
      await other.query('ROLLBACK');
      other.release();
    }
    expect(await everything()).toEqual(old);

    // An account from before the upgrade can report, and a second run of the file keeps the report.
    const reports = createPostgresReportStore(app, DEFAULT_SAFETY);
    const report = {
      id: 'report_1',
      reportedLocalpart: newMatrixIdentifiers().localpart,
      category: 'other',
      messageCount: 1,
      ciphertext: randomBytes(40),
    } as const;
    expect(await reports.submit('acct_1', report)).toBe(true);
    const admin = { username: 'admin', sessionId: 'session' };
    expect(await reports.read(report.id, admin)).toEqual(report.ciphertext);
    await owner.query(readFileSync(path.join(MIGRATIONS, REPORTS_FILE), 'utf8'));
    expect(await reports.read(report.id, admin)).toEqual(report.ciphertext);
    expect((await owner.query('SELECT 1 FROM messenger_report_access')).rows).toHaveLength(2);
    expect(await everything()).toEqual(old);
  });

  /** Tables, functions and triggers of the messenger, with what the relay role may do with them. */
  const messengerSchema = async (pool: Pool): Promise<readonly unknown[]> => {
    const res = await pool.query(
      `SELECT 'table' AS kind, c.relname AS name,
              has_table_privilege('dayflow_app', c.oid, 'SELECT') AS is_open
       FROM pg_class c
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
         AND c.relname ~ '^(matrix|messenger|messaging)_'
       UNION ALL
       SELECT 'function', p.oid::regprocedure::text,
              has_function_privilege('dayflow_app', p.oid, 'EXECUTE')
       FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'messenger\\_%'
       UNION ALL
       SELECT 'trigger', t.tgname, FALSE FROM pg_trigger t WHERE t.tgname LIKE 'messenger\\_%'
       ORDER BY 1, 2`,
    );
    return res.rows;
  };

  it('then takes the files below 013 in number, although 013 is already applied', async () => {
    const applied = async (): Promise<readonly string[]> =>
      (await owner.query('SELECT version FROM schema_migrations ORDER BY 1')).rows.map(
        (row: { version: string }) => row.version,
      );
    const all = async (): Promise<readonly unknown[]> => {
      const tables = await owner.query<{ name: string }>(
        `SELECT tablename AS name FROM pg_tables
         WHERE schemaname = 'public' AND tablename <> 'schema_migrations'
           AND tablename !~ '^messenger_(reset|restart|security)_' ORDER BY 1`,
      );
      return Promise.all(
        tables.rows.map(
          async ({ name: table }) =>
            (await owner.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY 1`)).rows,
        ),
      );
    };
    expect(await applied()).toContain(NAMES_FILE);
    for (const file of RESET_FILES) expect(await applied()).not.toContain(file);
    const old = await all();
    const schemaBefore = await messengerSchema(owner);
    for (const file of RESET_FILES) cpSync(path.join(MIGRATIONS, file), path.join(before, file));

    // The foreign keys need the accounts for a moment. If they stay in use, nothing is left behind.
    const other = await app.connect();
    try {
      await other.query('BEGIN');
      await other.query("UPDATE accounts SET updated_at = updated_at WHERE id = 'nobody'");
      await expect(runMigrations(owner, before)).rejects.toMatchObject({ code: '55P03' });
    } finally {
      await other.query('ROLLBACK');
      other.release();
    }
    expect(await messengerSchema(owner)).toEqual(schemaBefore);

    expect((await runMigrations(owner, before)).applied).toEqual(RESET_FILES);
    expect((await runMigrations(owner, before)).applied).toEqual([]);
    expect(await all()).toEqual(old);
    // What 013 brought still answers.
    const names = await owner.query(
      'SELECT display_name FROM messenger_names(ARRAY(SELECT localpart FROM matrix_identities))',
    );
    expect(names.rows).toEqual([{ display_name: 'Person' }]);

    // An account from before the upgrade gets a permission, and a second run of the files keeps it.
    const reset = createPostgresResetStore(app);
    expect(await reset.readFacts('acct_1', 'fam_live')).toMatchObject({
      passkeys: [],
      totpVerifiedAt: null,
      emailSince: null,
      lostFactors: [],
    });
    const permission = { id: 'permission_1', deviceId: 'dev_live', method: 'passkey' } as const;
    expect(await reset.grantPermission('acct_1', permission)).not.toBeNull();
    for (const file of RESET_FILES) {
      await owner.query(readFileSync(path.join(MIGRATIONS, file), 'utf8'));
    }
    const tie = { permissionId: permission.id, deviceId: 'dev_live', masterKey: 'A'.repeat(43) };
    expect(await reset.tiePermission('acct_1', tie)).not.toBeNull();
    expect(await all()).toEqual(old);
  });

  it('ends like a new database that takes every file in the order of the numbers', async () => {
    const files = readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(files.indexOf(RESET_FILES[0] ?? '')).toBeLessThan(files.indexOf(NAMES_FILE));
    const fresh = `fresh_${randomBytes(6).toString('hex')}`;
    await server.query(`CREATE DATABASE ${fresh}`);
    const freshOwner = createDbPool(inDatabase(MIGRATE_URL ?? '', fresh));
    try {
      expect((await runMigrations(freshOwner)).applied).toEqual(files);
      expect((await runMigrations(freshOwner)).applied).toEqual([]);
      // What came after 013 is still to take. Then both have all of them, each in its own order.
      expect((await runMigrations(owner)).applied).toEqual(files.filter((f) => f > NAMES_FILE));
      const upgraded = await messengerSchema(owner);
      expect(upgraded.length).toBeGreaterThan(40);
      expect(await messengerSchema(freshOwner)).toEqual(upgraded);
    } finally {
      await freshOwner.end();
      await server.query(`DROP DATABASE ${fresh}`);
    }
  });
});
