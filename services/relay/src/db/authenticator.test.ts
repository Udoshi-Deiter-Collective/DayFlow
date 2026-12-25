import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from './migrate.js';
import { createDbPool, withAccountTx } from './pool.js';
import {
  createMemoryRepository,
  createPostgresRepository,
  type RelayRepository,
} from './repository.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];
const live = Boolean(MIGRATE_URL && APP_URL);

describe.each([
  ['memory', true],
  ['Postgres', live],
] as const)('storing a confirmed authenticator and asking for a session: %s', (kind, enabled) => {
  const accounts: string[] = [];
  let repo: RelayRepository;
  let pools: Pool[] = [];

  beforeAll(async () => {
    if (!enabled) return;
    if (kind === 'memory') {
      repo = createMemoryRepository();
      return;
    }
    const migrator = createDbPool(MIGRATE_URL ?? '');
    const app = createDbPool(APP_URL ?? '');
    pools = [app, migrator];
    await runMigrations(migrator);
    repo = createPostgresRepository(app);
  });

  afterAll(async () => {
    const [app] = pools;
    for (const id of app ? accounts : []) {
      if (app) {
        await withAccountTx(app, id, (c) => c.query('DELETE FROM accounts WHERE id = $1', [id]));
      }
    }
    await Promise.all(pools.map((pool) => pool.end()));
  });

  const newAccount = async (): Promise<string> => {
    const id = `acct_${randomBytes(6).toString('hex')}`;
    await repo.createAccount({
      id,
      email: `${id}@example.test`,
      displayName: 'Owner',
      emailVerifiedAt: new Date().toISOString(),
      wrappedDek: randomBytes(48),
    });
    accounts.push(id);
    return id;
  };
  const secret = (name: string): Buffer => Buffer.from(name);
  const activate = (id: string, name: string, replaces: string | null) =>
    repo.activateTotpFactor(id, {
      encryptedSecret: secret(name),
      recoveryHashes: [`${name}-recovery`],
      replaces: replaces === null ? null : secret(replaces),
    });
  const stored = async (id: string) => {
    const factor = await repo.getTotpFactor(id);
    return factor && [factor.encryptedSecret.toString(), ...factor.recoveryHashes];
  };

  it.skipIf(!enabled)('replaces only the authenticator it was started for', async () => {
    const id = await newAccount();
    expect(await activate(id, 'first', null)).toBe(true);
    expect((await repo.getTotpFactor(id))?.verifiedAt).not.toBeNull();
    expect(await activate(id, 'stale', null)).toBe(false);
    expect(await activate(id, 'stale', 'other')).toBe(false);
    expect(await stored(id)).toEqual(['first', 'first-recovery']);
    expect(await activate(id, 'second', 'first')).toBe(true);
    expect(await stored(id)).toEqual(['second', 'second-recovery']);
  });

  it.skipIf(!enabled)('does not bring back an authenticator that was turned off', async () => {
    const id = await newAccount();
    await activate(id, 'first', null);
    expect(await repo.deleteTotpFactor(id, secret('other'))).toBe(false);
    expect(await stored(id)).toEqual(['first', 'first-recovery']);
    expect(await repo.deleteTotpFactor(id, secret('first'))).toBe(true);
    expect(await activate(id, 'second', 'first')).toBe(false);
    expect(await repo.getTotpFactor(id)).toBeNull();
  });

  it.skipIf(!enabled)('lets one of several replacements win', async () => {
    const id = await newAccount();
    await activate(id, 'first', null);
    const names = ['a', 'b', 'c', 'd', 'e'];
    const won = await Promise.all(names.map((name) => activate(id, name, 'first')));
    expect(won.filter(Boolean)).toHaveLength(1);
    const winner = names[won.indexOf(true)] ?? '';
    expect(await stored(id)).toEqual([winner, `${winner}-recovery`]);
  });

  it.skipIf(!enabled)('knows whether a sign-in still exists', async () => {
    const id = await newAccount();
    const deviceId = `dev_${id}`;
    await repo.createDevice(id, {
      id: deviceId,
      label: 'Browser',
      platform: 'web',
      approvalStatus: 'approved',
      approvedAt: new Date().toISOString(),
    });
    const signIn = (familyId: string, expiresInMs: number) =>
      repo.createRefreshSession(id, {
        id: `sess_${familyId}`,
        familyId,
        deviceId,
        tokenHash: randomBytes(32).toString('hex'),
        expiresAt: new Date(Date.now() + expiresInMs),
      });
    const [current, old] = [`cur_${id}`, `old_${id}`];
    await signIn(current, 60_000);
    await signIn(old, -1000);
    expect(await repo.isRefreshFamilyActive(id, old)).toBe(false);
    expect(await repo.isRefreshFamilyActive(await newAccount(), current)).toBe(false);
    await repo.rotateRefreshSession(id, {
      oldSessionId: `sess_${current}`,
      newSessionId: `next_${current}`,
      familyId: current,
      deviceId,
      newTokenHash: randomBytes(32).toString('hex'),
      newExpiresAt: new Date(Date.now() + 60_000),
    });
    expect(await repo.isRefreshFamilyActive(id, current)).toBe(true);
    await repo.revokeRefreshFamily(id, current, false);
    expect(await repo.isRefreshFamilyActive(id, current)).toBe(false);
  });

  // Not listed as skipped for memory: the database run fails when any test is skipped.
  if (kind !== 'memory') {
    it.skipIf(!enabled)(
      'treats an unconfirmed row from an older version as no authenticator',
      async () => {
        const id = await newAccount();
        const [app] = pools;
        if (!app) throw new Error('No pool');
        await withAccountTx(app, id, (c) =>
          c.query('INSERT INTO totp_factors (account_id, encrypted_secret) VALUES ($1, $2)', [
            id,
            secret('left-over'),
          ]),
        );
        expect((await repo.getTotpFactor(id))?.verifiedAt).toBeNull();
        expect(await activate(id, 'first', null)).toBe(true);
        expect(await stored(id)).toEqual(['first', 'first-recovery']);
      },
    );
  }
});
