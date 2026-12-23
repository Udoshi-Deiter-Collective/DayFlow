import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { createDbPool } from './pool.js';

export interface MigrationResult {
  readonly applied: readonly string[];
  readonly skipped: readonly string[];
}

/** Any fixed number, the same in every relay. */
const MIGRATION_LOCK = 7_140_061;

function resolveMigrationsDir(): string {
  const local = fileURLToPath(new URL('./migrations', import.meta.url));
  if (existsSync(local)) return local;
  const srcFallback = fileURLToPath(new URL('../../src/db/migrations', import.meta.url));
  if (existsSync(srcFallback)) return srcFallback;
  throw new Error(
    `Could not locate SQL migrations directory (checked ${local} and ${srcFallback})`,
  );
}

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Forward-only, versioned, checksum-verified SQL migrator.
 * Run with the owner role (`DATABASE_MIGRATE_URL`), never the non-DDL runtime role.
 */
export async function runMigrations(
  pool: Pool,
  migrationsDir: string = resolveMigrationsDir(),
): Promise<MigrationResult> {
  // One migrator at a time. The lock belongs to this connection and ends with it.
  const holder = await pool.connect();
  try {
    await holder.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    return await applyMigrations(pool, migrationsDir);
  } finally {
    await holder
      .query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK])
      .finally(() => holder.release());
  }
}

async function applyMigrations(pool: Pool, migrationsDir: string): Promise<MigrationResult> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    TEXT PRIMARY KEY,
      checksum   TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const existingRows = await pool.query<{ version: string; checksum: string }>(
    'SELECT version, checksum FROM schema_migrations',
  );
  const existing = new Map(existingRows.rows.map((r) => [r.version, r.checksum]));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const file of files) {
    const sql = readFileSync(`${migrationsDir}/${file}`, 'utf8');
    const checksum = sha256(sql);
    const prev = existing.get(file);
    if (prev !== undefined) {
      if (prev !== checksum) {
        throw new Error(
          `Migration checksum mismatch for ${file}: expected ${prev}, got ${checksum}. ` +
            'Migrations are immutable once applied — create a new numbered migration instead.',
        );
      }
      skipped.push(file);
      continue;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [
        file,
        checksum,
      ]);
      await client.query('COMMIT');
      applied.push(file);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  return { applied, skipped };
}

// CLI execution: `pnpm relay:migrate`
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env['DATABASE_MIGRATE_URL'] || process.env['DATABASE_URL'];
  if (!url) {
    console.error('relay:migrate requires DATABASE_MIGRATE_URL (or DATABASE_URL)');
    process.exit(1);
  }
  const pool = createDbPool(url);
  try {
    const res = await runMigrations(pool);
    console.log(
      `relay:migrate complete — applied: [${res.applied.join(', ')}], skipped: [${res.skipped.join(', ')}]`,
    );
  } finally {
    await pool.end();
  }
}
