import { Pool, type PoolClient } from 'pg';

export function createDbPool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

/**
 * Execute queries inside a single Postgres transaction with `app.current_account_id` set via
 * `SET LOCAL` so Postgres Row-Level Security (RLS) enforces tenant isolation on every statement.
 */
export async function withAccountTx<T>(
  pool: Pool,
  accountId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (!accountId.trim()) {
    throw new Error('withAccountTx requires a non-empty accountId');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_account_id', $1, true)", [accountId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Makes refreshing and ending the sessions of one account take turns. A refresh inserts a new row,
 * which a revocation running at the same moment cannot see, so the new session would outlive it.
 * Take this lock first, before devices and refresh sessions.
 */
export async function lockAccountSessions(client: PoolClient, accountId: string): Promise<void> {
  await client.query('SELECT 1 FROM accounts WHERE id = $1 FOR NO KEY UPDATE', [accountId]);
}

export async function checkDbHealth(pool: Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
