/** What every reset store must do. Run against Postgres and against memory. */

import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { newUlid } from '../crypto/ulid.js';
import type { AdminRepository } from '../db/admin-repository.js';
import type { RelayRepository } from '../db/repository.js';
import { type FactorFacts, methodFor, SETTLED_MS } from './factors.js';
import { RESET_PERMISSION_TTL_MS, type ResetStore } from './reset-store.js';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

export interface StoredPermission {
  readonly id: string;
  readonly deviceId: string;
  readonly method: string;
  readonly state: string;
  readonly masterKey: string | null;
}

export interface ResetDriver {
  readonly store: ResetStore;
  readonly repo: RelayRepository;
  readonly admin: AdminRepository;
  /** A new account. Its address was verified with it, later, or never. */
  newAccount(email?: 'with_account' | 'later' | 'never'): Promise<string>;
  /** Let time pass for everything the store looks at. */
  advance(ms: number): Promise<void>;
  /** As stored, oldest first. */
  permissions(accountId: string): Promise<readonly StoredPermission[]>;
  /** Removes the row itself, as a purge does. */
  deleteDevice(accountId: string, deviceId: string): Promise<void>;
}

export interface Person {
  readonly accountId: string;
  readonly deviceId: string;
  readonly familyId: string;
}

export const newMasterKey = (): string => randomBytes(32).toString('base64').replace(/=+$/, '');
const uid = (prefix: string): string => `${prefix}_${randomBytes(8).toString('hex')}`;

/** People and what they do, on either store. Also used by the race tests on Postgres. */
export function createResetActors(driver: ResetDriver) {
  const { store, repo, admin } = driver;

  const addDevice = async (
    accountId: string,
    approvalStatus: 'approved' | 'pending' = 'approved',
  ): Promise<string> => {
    const id = uid('dev');
    await repo.createDevice(accountId, {
      id,
      label: 'Laptop',
      platform: 'web',
      approvalStatus,
      approvedAt: approvalStatus === 'approved' ? new Date().toISOString() : null,
    });
    return id;
  };
  const signIn = async (accountId: string, deviceId: string): Promise<string> => {
    const familyId = uid('fam');
    await repo.createRefreshSession(accountId, {
      id: uid('ses'),
      familyId,
      deviceId,
      tokenHash: uid('hash'),
      expiresAt: new Date(Date.now() + 30 * 24 * HOUR),
    });
    return familyId;
  };
  /** An account with one approved device and a sign-in on it. */
  const person = async (email?: 'with_account' | 'later' | 'never'): Promise<Person> => {
    const accountId = await driver.newAccount(email);
    const deviceId = await addDevice(accountId);
    return { accountId, deviceId, familyId: await signIn(accountId, deviceId) };
  };
  const addPasskey = async (accountId: string): Promise<{ id: string; credentialId: string }> => {
    const passkey = { id: uid('pk'), credentialId: uid('cred') };
    await repo.insertPasskey(accountId, {
      ...passkey,
      publicKey: randomBytes(32),
      counter: 0,
      deviceType: 'singleDevice',
      backedUp: false,
      transports: [],
      label: 'Passkey',
    });
    return passkey;
  };
  const note = (accountId: string, eventType: string): Promise<void> =>
    repo.appendAuditEvent(accountId, {
      id: newUlid(),
      deviceId: null,
      eventType,
      ipHash: null,
      metadata: {},
    });
  /** As the route does it: the row goes, and the event stays. */
  const removePasskey = async (accountId: string, passkeyId: string): Promise<void> => {
    expect(await repo.deletePasskey(accountId, passkeyId)).toBe(true);
    await note(accountId, 'passkey.removed');
  };
  /** A confirmed authenticator. Returns its stored secret. */
  const addAuthenticator = async (accountId: string, replaces: Buffer | null = null) => {
    const encryptedSecret = randomBytes(40);
    const done = await repo.activateTotpFactor(accountId, {
      encryptedSecret,
      recoveryHashes: [],
      replaces,
    });
    expect(done).toBe(true);
    if (replaces) await note(accountId, 'totp.replaced');
    return encryptedSecret;
  };
  const adminDid = (action: string, targetId: string, details: Record<string, unknown>) =>
    admin.appendAdminAudit({
      id: newUlid(),
      adminUsername: 'admin',
      sessionId: null,
      action,
      targetType: null,
      targetId,
      details,
      ipHash: null,
    });
  const facts = async ({ accountId, familyId }: Person): Promise<FactorFacts> => {
    const read = await store.readFacts(accountId, familyId);
    if (!read) throw new Error('no facts');
    return read;
  };
  const grant = async ({ accountId, deviceId }: Person, id = newUlid()) =>
    store.grantPermission(accountId, { id, deviceId, method: 'passkey' });
  /** A permission, or the test fails. */
  const granted = async (who: Person): Promise<string> => {
    const permission = await grant(who);
    if (!permission) throw new Error('no permission');
    return permission.permissionId;
  };
  const tie = ({ accountId, deviceId }: Person, permissionId: string, masterKey: string) =>
    store.tiePermission(accountId, { permissionId, deviceId, masterKey });

  return {
    addDevice,
    signIn,
    person,
    addPasskey,
    removePasskey,
    addAuthenticator,
    note,
    adminDid,
    facts,
    grant,
    granted,
    tie,
  };
}

export function describeResetStore(name: string, createDriver: () => Promise<ResetDriver>): void {
  describe(name, () => {
    let driver: ResetDriver;
    let store: ResetStore;
    let actors: ReturnType<typeof createResetActors>;
    let ann: Person;
    beforeEach(async () => {
      driver = await createDriver();
      store = driver.store;
      actors = createResetActors(driver);
      ann = await actors.person();
    });

    describe('the facts of an account', () => {
      it('has only email for a new account, from the beginning', async () => {
        const facts = await actors.facts(ann);
        expect(facts).toEqual({
          now: expect.any(Number),
          sessionStartedAt: expect.any(Number),
          passkeys: [],
          totpVerifiedAt: null,
          emailSince: 0,
          lostFactors: [],
        });
        expect(Math.abs(facts.now - Date.now())).toBeLessThan(MINUTE);
        expect(Math.abs(facts.sessionStartedAt - facts.now)).toBeLessThan(MINUTE);
      });

      it('knows no address that was never verified, and when one was verified later', async () => {
        const never = await actors.person('never');
        expect((await actors.facts(never)).emailSince).toBeNull();
        expect(methodFor(await actors.facts(never))).toEqual({ kind: 'none' });

        const later = await actors.person('later');
        const facts = await actors.facts(later);
        expect(Math.abs((facts.emailSince ?? 0) - facts.now)).toBeLessThan(MINUTE);
        expect(methodFor(facts).kind).toBe('settling');
      });

      it('answers null for an unknown account and for a sign-in of somebody else', async () => {
        const ben = await actors.person();
        expect(await store.readFacts(ann.accountId, 'fam_unknown')).toBeNull();
        expect(await store.readFacts(ann.accountId, ben.familyId)).toBeNull();
        expect(await store.readFacts('acct_unknown', ann.familyId)).toBeNull();
      });

      it('takes the beginning of the sign-in, not its last refresh', async () => {
        const before = await actors.facts(ann);
        await driver.advance(3 * HOUR);
        await driver.repo.createRefreshSession(ann.accountId, {
          id: newUlid(),
          familyId: ann.familyId,
          deviceId: ann.deviceId,
          tokenHash: newUlid(),
          expiresAt: new Date(Date.now() + HOUR),
        });
        const after = await actors.facts(ann);
        // The age of the sign-in has grown by the three hours, on either kind of clock.
        const age = (facts: typeof before): number => facts.now - facts.sessionStartedAt;
        expect(age(after)).toBeGreaterThanOrEqual(3 * HOUR);
        expect(age(after) - age(before)).toBeGreaterThanOrEqual(3 * HOUR);
      });

      it('reports a factor that was added in this session, with its time', async () => {
        await driver.advance(2 * HOUR);
        const { credentialId } = await actors.addPasskey(ann.accountId);
        await actors.addAuthenticator(ann.accountId);
        const facts = await actors.facts(ann);
        expect(facts.passkeys).toEqual([{ id: credentialId, createdAt: expect.any(Number) }]);
        expect(facts.passkeys[0]?.createdAt).toBeGreaterThan(facts.sessionStartedAt);
        expect(facts.totpVerifiedAt).toBeGreaterThan(facts.sessionStartedAt);
        expect(methodFor(facts).kind).toBe('settling');
      });

      it('counts a passkey once it is older than a day and than the sign-in', async () => {
        const { credentialId } = await actors.addPasskey(ann.accountId);
        await driver.advance(SETTLED_MS + MINUTE);
        expect(methodFor(await actors.facts(ann))).toEqual({
          kind: 'sign_in_again',
          method: 'passkey',
        });
        const again = { ...ann, familyId: await actors.signIn(ann.accountId, ann.deviceId) };
        expect(methodFor(await actors.facts(again))).toEqual({
          kind: 'now',
          method: 'passkey',
          passkeyIds: [credentialId],
        });
      });

      it('reports a removed passkey, and a removed or replaced authenticator, as lost', async () => {
        const passkey = await actors.addPasskey(ann.accountId);
        const first = await actors.addAuthenticator(ann.accountId);
        await driver.advance(HOUR);
        await actors.removePasskey(ann.accountId, passkey.id);
        const second = await actors.addAuthenticator(ann.accountId, first);
        await driver.advance(HOUR);
        expect(await driver.repo.deleteTotpFactor(ann.accountId, second)).toBe(true);
        await actors.note(ann.accountId, 'totp.disabled');

        const facts = await actors.facts(ann);
        expect(facts.passkeys).toEqual([]);
        expect(facts.totpVerifiedAt).toBeNull();
        const ago = (method: string) =>
          facts.lostFactors
            .filter((lost) => lost.method === method)
            .map((lost) => Math.round((facts.now - lost.at) / HOUR))
            .sort();
        expect(ago('passkey')).toEqual([1]);
        expect(ago('totp')).toEqual([0, 1]);
        // Not email, although it is the only one left.
        expect(methodFor(facts).kind).toBe('settling');
      });

      it('takes a setup of an authenticator that was never finished for nothing', async () => {
        await actors.note(ann.accountId, 'totp.enrollment_started');
        await actors.note(ann.accountId, 'totp.enrollment_abandoned');
        await actors.note(ann.accountId, 'totp.enabled');
        await actors.note(ann.accountId, 'passkey.added');
        expect((await actors.facts(ann)).lostFactors).toEqual([]);
      });

      it('sees what an administrator removed, for this account only', async () => {
        const ben = await actors.person();
        await actors.adminDid('user.totp_reset', ann.accountId, {});
        await actors.adminDid('user.passkey_removed', 'pk_1', { accountId: ann.accountId });
        await actors.adminDid('user.device_revoked', 'dev_1', { accountId: ann.accountId });
        const lost = (await actors.facts(ann)).lostFactors.map((l) => l.method).sort();
        expect(lost).toEqual(['passkey', 'totp']);
        expect((await actors.facts(ben)).lostFactors).toEqual([]);
      });

      it('forgets a loss after two days, and the events of others always', async () => {
        const ben = await actors.person();
        await actors.note(ann.accountId, 'passkey.removed');
        expect((await actors.facts(ben)).lostFactors).toEqual([]);
        await driver.advance(2 * SETTLED_MS + MINUTE);
        expect((await actors.facts(ann)).lostFactors).toEqual([]);
      });
    });

    describe('a permission', () => {
      it('lasts 10 minutes and is stored with its device and method', async () => {
        const id = newUlid();
        const permission = await store.grantPermission(ann.accountId, {
          id,
          deviceId: ann.deviceId,
          method: 'totp',
        });
        expect(permission?.permissionId).toBe(id);
        const left = Date.parse(permission?.expiresAt ?? '') - Date.now();
        expect(Math.abs(left - RESET_PERMISSION_TTL_MS)).toBeLessThan(MINUTE);
        expect(await driver.permissions(ann.accountId)).toEqual([
          { id, deviceId: ann.deviceId, method: 'totp', state: 'granted', masterKey: null },
        ]);
      });

      it('is given only to an approved device of the account itself', async () => {
        const ben = await actors.person();
        const pending = await actors.addDevice(ann.accountId, 'pending');
        const revoked = await actors.addDevice(ann.accountId);
        await driver.repo.revokeDevice(ann.accountId, revoked);
        for (const deviceId of [ben.deviceId, pending, revoked, 'dev_unknown']) {
          expect(await actors.grant({ ...ann, deviceId }), deviceId).toBeNull();
        }
        expect(await driver.permissions(ann.accountId)).toEqual([]);
      });

      it('is not given to a suspended account, or to one that is about to be deleted', async () => {
        const ben = await actors.person();
        await driver.admin.updateAccount(ann.accountId, { suspend: true });
        await driver.repo.requestAccountDeletion(ben.accountId, new Date(Date.now() + HOUR));
        expect(await actors.grant(ann)).toBeNull();
        expect(await actors.grant(ben)).toBeNull();
      });

      it('is tied to one key, once, by the device that passed', async () => {
        const id = await actors.granted(ann);
        const key = newMasterKey();
        const tied = await actors.tie(ann, id, key);
        expect(tied?.permissionId).toBe(id);
        expect(await driver.permissions(ann.accountId)).toMatchObject([{ id, masterKey: key }]);
        // After a lost answer the client repeats it.
        expect(await actors.tie(ann, id, key)).toEqual(tied);
        expect(await actors.tie(ann, id, newMasterKey())).toBeNull();
        expect(await driver.permissions(ann.accountId)).toMatchObject([{ id, masterKey: key }]);
      });

      it('refuses another device, also with the key that is already tied', async () => {
        const laptop = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
        const id = await actors.granted(ann);
        const key = newMasterKey();
        expect(await actors.tie(laptop, id, key)).toBeNull();
        expect(await actors.tie(ann, id, key)).not.toBeNull();
        expect(await actors.tie(laptop, id, key)).toBeNull();
      });

      it('gives the same refusal to another account and for an unknown permission', async () => {
        const ben = await actors.person();
        const id = await actors.granted(ann);
        expect(await actors.tie(ben, id, newMasterKey())).toBeNull();
        expect(await actors.tie({ ...ben, deviceId: ann.deviceId }, id, newMasterKey())).toBeNull();
        expect(await actors.tie(ann, newUlid(), newMasterKey())).toBeNull();
        expect(await store.voidPermission(ben.accountId, id)).toBe(false);
        expect(await driver.permissions(ann.accountId)).toMatchObject([
          { state: 'granted', masterKey: null },
        ]);
      });

      it('ends after 10 minutes, tied or not', async () => {
        const untied = await actors.granted(ann);
        await driver.advance(RESET_PERMISSION_TTL_MS - MINUTE);
        expect(await actors.tie(ann, untied, newMasterKey())).not.toBeNull();
        await driver.advance(2 * MINUTE);
        expect(await actors.tie(ann, untied, newMasterKey())).toBeNull();

        const ben = await actors.person();
        const id = await actors.granted(ben);
        const key = newMasterKey();
        await driver.advance(RESET_PERMISSION_TTL_MS + MINUTE);
        expect(await actors.tie(ben, id, key)).toBeNull();
        expect(await driver.permissions(ben.accountId)).toMatchObject([{ masterKey: null }]);
      });

      it('stays void, whatever comes later', async () => {
        const id = await actors.granted(ann);
        const key = newMasterKey();
        expect(await actors.tie(ann, id, key)).not.toBeNull();
        expect(await store.voidPermission(ann.accountId, id)).toBe(true);
        expect(await store.voidPermission(ann.accountId, id)).toBe(false);
        expect(await actors.tie(ann, id, key)).toBeNull();
        expect(await actors.tie(ann, id, newMasterKey())).toBeNull();
        // A new one does not bring the old one back.
        await actors.granted(ann);
        expect(await actors.tie(ann, id, key)).toBeNull();
        expect((await driver.permissions(ann.accountId)).map((p) => p.state)).toEqual([
          'voided',
          'granted',
        ]);
      });

      it('ends the earlier unused ones of the account when a new one is given', async () => {
        const ben = await actors.person();
        const bens = await actors.granted(ben);
        const first = await actors.granted(ann);
        const key = newMasterKey();
        await actors.tie(ann, first, key);
        const second = await actors.granted(ann);
        expect(await actors.tie(ann, first, key)).toBeNull();
        expect(await actors.tie(ann, second, newMasterKey())).not.toBeNull();
        expect((await driver.permissions(ann.accountId)).map((p) => p.state)).toEqual([
          'voided',
          'granted',
        ]);
        expect(await actors.tie(ben, bens, newMasterKey())).not.toBeNull();
      });

      it('goes with its device and with its account', async () => {
        const laptop = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
        const ben = await actors.person();
        await actors.granted(ben);
        const id = await actors.granted(laptop);
        await driver.deleteDevice(ann.accountId, laptop.deviceId);
        expect(await driver.permissions(ann.accountId)).toEqual([]);
        expect(await actors.tie(laptop, id, newMasterKey())).toBeNull();

        await actors.granted(ann);
        await driver.admin.manageAccountDeletion(ann.accountId, 'purge');
        expect(await driver.permissions(ann.accountId)).toEqual([]);
        expect(await driver.permissions(ben.accountId)).toHaveLength(1);
      });
    });
  });
}
