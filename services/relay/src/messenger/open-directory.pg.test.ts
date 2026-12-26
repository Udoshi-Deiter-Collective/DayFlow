/** 024_messenger_open_directory.sql, on a real database and as the relay's role. */

import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { createDbPool } from '../db/pool.js';
import { createPostgresRepository } from '../db/repository.js';
import { createPostgresOpenDirectory } from './open-directory.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];

describe.skipIf(!MIGRATE_URL || !APP_URL)('the open directory on Postgres', () => {
  let owner: Pool;
  let app: Pool;
  const accounts: string[] = [];

  beforeAll(async () => {
    owner = createDbPool(MIGRATE_URL ?? '');
    app = createDbPool(APP_URL ?? '');
    await runMigrations(owner);
  });
  afterAll(async () => {
    await owner.query('DELETE FROM accounts WHERE id = ANY($1)', [accounts]);
    await Promise.all([owner.end(), app.end()]);
  });

  const person = async (): Promise<string> => {
    const id = `acct_open_${randomBytes(8).toString('hex')}`;
    accounts.push(id);
    await createPostgresRepository(app).createAccount({
      id,
      email: `${id}@example.test`,
      displayName: 'Account',
      emailVerifiedAt: null,
      wrappedDek: randomBytes(48),
    });
    return id;
  };
  const ours = async () =>
    (await createPostgresOpenDirectory(app).members()).filter((m) =>
      accounts.includes(m.accountId),
    );

  it('gives everyone active a name once, and leaves a suspended account out', async () => {
    const [ann, ben] = [await person(), await person()];
    const first = await ours();
    expect(first.map((m) => m.accountId).sort()).toEqual([ann, ben].sort());
    for (const { localpart } of first) expect(localpart).toMatch(/^u[0-9a-f]{32}$/);
    // Also when several ask at once, a name never changes.
    const [again] = await Promise.all([ours(), ours(), ours()]);
    expect(new Set(again)).toEqual(new Set(first));

    await owner.query('UPDATE accounts SET suspended_at = NOW() WHERE id = $1', [ben]);
    expect((await ours()).map((m) => m.accountId)).toEqual([ann]);
    const names = first.map((m) => m.localpart);
    const annName = first.find((m) => m.accountId === ann)?.localpart;
    expect([...(await createPostgresOpenDirectory(app).activeAmong(names))]).toEqual([annName]);
  });

  it('is all that the relay role can see of other people', async () => {
    await person();
    await ours();
    expect((await app.query('SELECT 1 FROM matrix_identities')).rowCount).toBe(0);
  });
});
