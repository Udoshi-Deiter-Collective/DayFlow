/** What every reset store must do. Run against Postgres and against memory. */

import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { newUlid } from '../crypto/ulid.js';
import type { AdminRepository } from '../db/admin-repository.js';
import type { RelayRepository } from '../db/repository.js';
import { type FactorFacts, methodFor, SETTLED_MS } from './factors.js';
import {
  NOTICE_GIVE_UP_MS,
  NOTICE_WAIT_MS,
  RESET_PERMISSION_TTL_MS,
  type ResetStore,
  type RestartOutcome,
} from './reset-store.js';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

export interface StoredPermission {
  readonly id: string;
  readonly deviceId: string;
  readonly method: string;
  readonly state: string;
  readonly masterKey: string | null;
}

export interface StoredNotice {
  readonly id: string;
  readonly outcome: string | null;
  readonly sentAs: string | null;
  readonly attempts: number;
}

/** A permission that is tied to a key, as Synapse names it: by Matrix name and key. */
export interface Tied {
  readonly id: string;
  readonly localpart: string;
  readonly masterKey: string;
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
  /** The Matrix name of the account, given now if it has none. */
  nameOf(accountId: string): Promise<string>;
  /** A messaging session on this device, as `openDevice` of the messenger store records it. */
  openSession(accountId: string, deviceId: string): Promise<string>;
  /** As stored, oldest first. */
  marks(accountId: string): Promise<readonly { id: string; deviceId: string | null }[]>;
  notices(accountId: string): Promise<readonly StoredNotice[]>;
  /** Every start and wait of the account as stored, oldest first. */
  waits(accountId: string): Promise<
    readonly {
      readonly id: string;
      readonly state: string;
      readonly reason: string | null;
      readonly weight: number;
      readonly step: number;
    }[]
  >;
  /** Removes the account itself, as the purge does. */
  deleteAccount(accountId: string): Promise<void>;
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
  /** A permission tied to a new key, ready for Synapse's question. */
  const tied = async (who: Person, masterKey = newMasterKey()): Promise<Tied> => {
    const id = await granted(who);
    if (!(await tie(who, id, masterKey))) throw new Error('not tied');
    return { id, masterKey, localpart: await driver.nameOf(who.accountId) };
  };
  const use = ({ localpart, masterKey }: Tied): Promise<boolean> =>
    store.usePermission({ localpart, masterKey });
  const report = ({ localpart, masterKey }: Tied, outcome: RestartOutcome): Promise<boolean> =>
    store.reportOutcome({ localpart, masterKey, outcome });
  /** What the security log holds about starting again, oldest first. */
  const restartEvents = async (accountId: string) =>
    (await repo.listAuditEvents(accountId, 200))
      .filter((event) => event.eventType.startsWith('messenger.restart'))
      .map(({ eventType, deviceId, metadata }) => ({ eventType, deviceId, metadata }))
      .reverse();
  const stateOf = async (accountId: string, id: string): Promise<string | undefined> =>
    (await driver.permissions(accountId)).find((p) => p.id === id)?.state;
  /** Everything that a use or a report can leave behind. */
  const traces = async (accountId: string, id: string) => ({
    state: await stateOf(accountId, id),
    events: (await restartEvents(accountId)).map((event) => event.eventType),
    marks: (await driver.marks(accountId)).map((mark) => mark.id),
    notices: (await driver.notices(accountId)).map(({ outcome, sentAs }) => ({ outcome, sentAs })),
  });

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
    tied,
    use,
    report,
    restartEvents,
    stateOf,
    traces,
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

    describe('Synapse asks whether a permission may be used', () => {
      const UNSENT = { outcome: null, sentAs: null };

      it('tied: says yes once, and stores the audit entry, the mark and the email job with it', async () => {
        const permission = await actors.tied(ann);
        expect(await actors.use(permission)).toBe(true);
        expect(await actors.traces(ann.accountId, permission.id)).toEqual({
          state: 'used',
          events: ['messenger.restarted'],
          marks: [permission.id],
          notices: [UNSENT],
        });
        expect(await actors.restartEvents(ann.accountId)).toEqual([
          {
            eventType: 'messenger.restarted',
            deviceId: ann.deviceId,
            metadata: { method: 'passkey' },
          },
        ]);
        expect(await driver.marks(ann.accountId)).toEqual([
          { id: permission.id, deviceId: ann.deviceId },
        ]);
      });

      it('used: refuses a second question, and writes nothing more', async () => {
        const permission = await actors.tied(ann);
        expect(await actors.use(permission)).toBe(true);
        const before = await actors.traces(ann.accountId, permission.id);
        expect(await actors.use(permission)).toBe(false);
        expect(await actors.traces(ann.accountId, permission.id)).toEqual(before);
      });

      it('replaced: refuses', async () => {
        const permission = await actors.tied(ann);
        await actors.use(permission);
        await actors.report(permission, 'replaced');
        expect(await actors.use(permission)).toBe(false);
        expect(await actors.stateOf(ann.accountId, permission.id)).toBe('replaced');
      });

      it('voided: refuses, for good', async () => {
        const permission = await actors.tied(ann);
        await actors.report(permission, 'refused');
        expect(await actors.use(permission)).toBe(false);
        await driver.advance(MINUTE);
        expect(await actors.use(permission)).toBe(false);
        expect(await actors.traces(ann.accountId, permission.id)).toMatchObject({
          state: 'voided',
          marks: [],
        });
      });

      it('gives one yes to 20 questions that arrive together', async () => {
        const permission = await actors.tied(ann);
        const answers = await Promise.all(Array.from({ length: 20 }, () => actors.use(permission)));
        expect(answers.filter(Boolean)).toHaveLength(1);
        expect(await actors.traces(ann.accountId, permission.id)).toEqual({
          state: 'used',
          events: ['messenger.restarted'],
          marks: [permission.id],
          notices: [UNSENT],
        });
      });

      it('refuses another key, another person, an unknown name and a permission without a key', async () => {
        const ben = await actors.person();
        const permission = await actors.tied(ann);
        const bens = await driver.nameOf(ben.accountId);
        const untied = await actors.granted(ben);
        const questions = [
          { ...permission, masterKey: newMasterKey() },
          { ...permission, localpart: bens },
          { ...permission, localpart: `u${'0'.repeat(32)}` },
          { ...permission, localpart: '' },
          { ...permission, masterKey: '' },
          { id: untied, localpart: bens, masterKey: newMasterKey() },
        ];
        for (const question of questions) {
          expect(await actors.use(question), JSON.stringify(question)).toBe(false);
          expect(await actors.report(question, 'refused')).toBe(false);
          expect(await actors.report(question, 'replaced')).toBe(false);
        }
        // None of them touched what is there.
        expect(await actors.stateOf(ben.accountId, untied)).toBe('granted');
        expect(await actors.traces(ann.accountId, permission.id)).toEqual({
          state: 'granted',
          events: [],
          marks: [],
          notices: [],
        });
        expect(await actors.use(permission)).toBe(true);
      });

      it('refuses a permission that has expired, or that a newer one has ended', async () => {
        const old = await actors.tied(ann);
        await driver.advance(RESET_PERMISSION_TTL_MS + MINUTE);
        expect(await actors.use(old)).toBe(false);

        const first = await actors.tied(ann);
        const second = await actors.tied(ann);
        expect(await actors.use(first)).toBe(false);
        expect(await actors.use(second)).toBe(true);
      });

      it('refuses while the account or the device that passed may not act', async () => {
        const suspended = await actors.person();
        const one = await actors.tied(suspended);
        await driver.admin.updateAccount(suspended.accountId, { suspend: true });
        expect(await actors.use(one)).toBe(false);

        const leaving = await actors.person();
        const two = await actors.tied(leaving);
        await driver.repo.requestAccountDeletion(leaving.accountId, new Date(Date.now() + HOUR));
        expect(await actors.use(two)).toBe(false);

        const three = await actors.tied(ann);
        await driver.repo.revokeDevice(ann.accountId, ann.deviceId);
        expect(await actors.use(three)).toBe(false);
        for (const who of [suspended, leaving, ann]) {
          expect(await driver.marks(who.accountId)).toEqual([]);
          expect(await actors.restartEvents(who.accountId)).toEqual([]);
        }
      });

      it('takes the newest permission that is tied to the key', async () => {
        const key = newMasterKey();
        const first = await actors.tied(ann, key);
        expect(await actors.report(first, 'refused')).toBe(true);
        const second = await actors.tied(ann, key);
        expect(await actors.use(second)).toBe(true);
        expect(await actors.stateOf(ann.accountId, first.id)).toBe('voided');
        expect(await actors.stateOf(ann.accountId, second.id)).toBe('used');
      });
    });

    describe('Synapse reports what became of it', () => {
      it('tied, replaced: ignored', async () => {
        const permission = await actors.tied(ann);
        expect(await actors.report(permission, 'replaced')).toBe(true);
        expect(await actors.traces(ann.accountId, permission.id)).toEqual({
          state: 'granted',
          events: [],
          marks: [],
          notices: [],
        });
        expect(await actors.use(permission)).toBe(true);
      });

      it('tied, refused: voided, with an audit entry and the email "refused", and no mark', async () => {
        const permission = await actors.tied(ann);
        expect(await actors.report(permission, 'refused')).toBe(true);
        expect(await actors.traces(ann.accountId, permission.id)).toEqual({
          state: 'voided',
          events: ['messenger.restart_refused'],
          marks: [],
          notices: [{ outcome: 'refused', sentAs: null }],
        });
        expect(await store.claimNotices(10)).toMatchObject([
          { id: permission.id, kind: 'refused' },
        ]);
      });

      it('used, replaced: replaced, and the email is due at once', async () => {
        const permission = await actors.tied(ann);
        await actors.use(permission);
        expect(await store.claimNotices(10)).toEqual([]);
        expect(await actors.report(permission, 'replaced')).toBe(true);
        expect(await actors.traces(ann.accountId, permission.id)).toEqual({
          state: 'replaced',
          events: ['messenger.restarted'],
          marks: [permission.id],
          notices: [{ outcome: 'replaced', sentAs: null }],
        });
        expect(await store.claimNotices(10)).toMatchObject([
          { id: permission.id, kind: 'replaced' },
        ]);
      });

      it('used, refused: voided, the mark removed, an audit entry and the email "refused"', async () => {
        const permission = await actors.tied(ann);
        await actors.use(permission);
        expect(await actors.report(permission, 'refused')).toBe(true);
        expect(await actors.traces(ann.accountId, permission.id)).toEqual({
          state: 'voided',
          events: ['messenger.restarted', 'messenger.restart_refused'],
          marks: [],
          notices: [{ outcome: 'refused', sentAs: null }],
        });
        expect(await store.claimNotices(10)).toMatchObject([
          { id: permission.id, kind: 'refused' },
        ]);
      });

      it('used, refused after the email went out: voided and no mark, and no second email', async () => {
        const permission = await actors.tied(ann);
        await actors.use(permission);
        await driver.advance(NOTICE_WAIT_MS + 1000);
        const [notice] = await store.claimNotices(10);
        expect(notice).toMatchObject({ id: permission.id, kind: 'unknown' });
        await store.finishNotice(permission.id, 'unknown');

        expect(await actors.report(permission, 'refused')).toBe(true);
        expect(await actors.traces(ann.accountId, permission.id)).toEqual({
          state: 'voided',
          events: ['messenger.restarted', 'messenger.restart_refused'],
          marks: [],
          notices: [{ outcome: null, sentAs: 'unknown' }],
        });
        await driver.advance(2 * HOUR);
        expect(await store.claimNotices(10)).toEqual([]);
      });

      it('replaced: every later report is ignored', async () => {
        const permission = await actors.tied(ann);
        await actors.use(permission);
        await actors.report(permission, 'replaced');
        const before = await actors.traces(ann.accountId, permission.id);
        expect(await actors.report(permission, 'refused')).toBe(true);
        expect(await actors.report(permission, 'replaced')).toBe(true);
        expect(await actors.traces(ann.accountId, permission.id)).toEqual(before);
        expect(before).toMatchObject({ state: 'replaced', marks: [permission.id] });
      });

      it('voided: every later report is ignored', async () => {
        const permission = await actors.tied(ann);
        await actors.report(permission, 'refused');
        const before = await actors.traces(ann.accountId, permission.id);
        expect(await actors.report(permission, 'replaced')).toBe(true);
        expect(await actors.report(permission, 'refused')).toBe(true);
        expect(await actors.traces(ann.accountId, permission.id)).toEqual(before);
      });

      it('ends as voided without a mark, whichever of yes and refusal arrives first', async () => {
        for (const order of ['use first', 'refusal first', 'together'] as const) {
          const who = await actors.person();
          const permission = await actors.tied(who);
          const steps = [() => actors.use(permission), () => actors.report(permission, 'refused')];
          if (order === 'together') await Promise.all(steps.map((step) => step()));
          else
            for (const step of order === 'use first' ? steps : [...steps].reverse()) await step();
          expect(await actors.traces(who.accountId, permission.id), order).toMatchObject({
            state: 'voided',
            marks: [],
            notices: [{ outcome: 'refused', sentAs: null }],
          });
        }
      });
    });

    describe('the devices with messages', () => {
      it('lists the approved devices of one account that have a messaging session', async () => {
        const ben = await actors.person();
        expect(await store.listDevices(ann.accountId)).toEqual([]);
        const first = await driver.openSession(ann.accountId, ann.deviceId);
        await driver.openSession(ben.accountId, ben.deviceId);
        await driver.advance(HOUR);
        const tablet = await actors.addDevice(ann.accountId);
        const second = await driver.openSession(ann.accountId, tablet);
        await actors.addDevice(ann.accountId); // approved, without messages
        const pending = await actors.addDevice(ann.accountId, 'pending');
        await driver.openSession(ann.accountId, pending);

        const listed = await store.listDevices(ann.accountId);
        expect(listed).toEqual([
          {
            deviceId: ann.deviceId,
            label: 'Laptop',
            matrixDeviceId: first,
            lastSeenAt: expect.any(String),
            approvedAt: expect.any(String),
          },
          expect.objectContaining({ deviceId: tablet, matrixDeviceId: second }),
        ]);
        expect(Date.parse(listed[0]?.approvedAt ?? '')).toBeLessThan(
          Date.parse(listed[1]?.approvedAt ?? ''),
        );
        expect((await store.listDevices(ben.accountId)).map((d) => d.deviceId)).toEqual([
          ben.deviceId,
        ]);
      });

      it('drops a device that was revoked or removed', async () => {
        const tablet = await actors.addDevice(ann.accountId);
        await driver.openSession(ann.accountId, ann.deviceId);
        await driver.openSession(ann.accountId, tablet);
        await driver.repo.revokeDevice(ann.accountId, tablet);
        expect((await store.listDevices(ann.accountId)).map((d) => d.deviceId)).toEqual([
          ann.deviceId,
        ]);
        await driver.deleteDevice(ann.accountId, ann.deviceId);
        expect(await store.listDevices(ann.accountId)).toEqual([]);
      });
    });

    describe('the mark', () => {
      /** Ann with a tablet beside her laptop, both approved a while ago, and messages started again. */
      const startedAgain = async () => {
        const tablet = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
        await driver.advance(HOUR);
        const permission = await actors.tied(ann);
        expect(await actors.use(permission)).toBe(true);
        return { tablet, permission };
      };
      const read = (who: Person) => store.readMark(who.accountId, who.deviceId);
      const answer = (who: Person, markId: string, said: 'me' | 'not_me') =>
        store.answerMark(who.accountId, { deviceId: who.deviceId, markId, answer: said });

      it('is not there before messages are started again', async () => {
        expect(await read(ann)).toBeNull();
        await actors.tied(ann);
        expect(await read(ann)).toBeNull();
      });

      it('says when, which device did it, and whether the asking device was approved before', async () => {
        const { tablet, permission } = await startedAgain();
        const mine = await read(ann);
        expect(mine).toEqual({
          markId: permission.id,
          at: expect.any(String),
          deviceId: ann.deviceId,
          byThisDevice: true,
          approvedBefore: true,
          answer: null,
        });
        expect(Math.abs(Date.parse(mine?.at ?? '') - Date.now())).toBeLessThan(MINUTE);
        expect(await read(tablet)).toMatchObject({ byThisDevice: false, approvedBefore: true });

        await driver.advance(HOUR);
        const phone = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
        expect(await read(phone)).toMatchObject({
          markId: permission.id,
          byThisDevice: false,
          approvedBefore: false,
        });
      });

      it('is shown to approved devices of the account only', async () => {
        const { permission } = await startedAgain();
        const ben = await actors.person();
        const pending = { ...ann, deviceId: await actors.addDevice(ann.accountId, 'pending') };
        expect(await read(ben)).toBeNull();
        expect(await read(pending)).toBeNull();
        expect(await store.readMark(ben.accountId, ann.deviceId)).toBeNull();
        expect(await store.readMark(ann.accountId, ben.deviceId)).toBeNull();
        expect(await answer(ben, permission.id, 'me')).toBe(false);
        expect(await answer(pending, permission.id, 'not_me')).toBe(false);
        expect(
          await store.answerMark(ben.accountId, {
            deviceId: ann.deviceId,
            markId: permission.id,
            answer: 'me',
          }),
        ).toBe(false);
      });

      it('keeps one answer for each device that is asked, which that device can change', async () => {
        const { tablet, permission } = await startedAgain();
        // A moment later: the test writes the approval in milliseconds, the database the mark in
        // microseconds, so within one millisecond the later of the two could look like the earlier.
        await driver.advance(MINUTE);
        const laptop = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
        expect(await read(laptop)).toMatchObject({ approvedBefore: false });
        // Not the device that did it, and not one that was approved afterwards.
        expect(await answer(ann, permission.id, 'me')).toBe(false);
        expect(await answer(laptop, permission.id, 'not_me')).toBe(false);
        expect(await answer(tablet, 'another-mark', 'me')).toBe(false);

        expect(await answer(tablet, permission.id, 'me')).toBe(true);
        expect(await read(tablet)).toMatchObject({ answer: 'me' });
        expect(await read(ann)).toMatchObject({ answer: null });
        expect(await answer(tablet, permission.id, 'not_me')).toBe(true);
        expect(await read(tablet)).toMatchObject({ answer: 'not_me' });
        // "It was me after all": the answer is the device's own, and it can take it back.
        expect(await answer(tablet, permission.id, 'me')).toBe(true);
        expect(await read(tablet)).toMatchObject({ answer: 'me' });
        expect(await answer(tablet, permission.id, 'not_me')).toBe(true);
        expect(await answer(tablet, permission.id, 'not_me')).toBe(true);
        expect(await read(tablet)).toMatchObject({ answer: 'not_me' });
        expect(await read(ann)).toMatchObject({ answer: null });
      });

      it('asks everyone again when messages are started again once more', async () => {
        const { tablet, permission } = await startedAgain();
        expect(await answer(tablet, permission.id, 'not_me')).toBe(true);
        await driver.advance(HOUR);
        const next = await actors.tied(tablet);
        expect(await actors.use(next)).toBe(true);

        expect(await read(ann)).toMatchObject({
          markId: next.id,
          byThisDevice: false,
          approvedBefore: true,
          answer: null,
        });
        expect(await read(tablet)).toMatchObject({ markId: next.id, byThisDevice: true });
        expect(await answer(ann, permission.id, 'me')).toBe(false);
        expect(await answer(ann, next.id, 'me')).toBe(true);
      });

      it('goes when Synapse refused after all, and the one before counts again', async () => {
        const { tablet, permission } = await startedAgain();
        expect(await answer(tablet, permission.id, 'not_me')).toBe(true);
        await actors.report(permission, 'replaced');
        await driver.advance(HOUR);
        const next = await actors.tied(ann);
        await actors.use(next);
        expect(await read(tablet)).toMatchObject({ markId: next.id, answer: null });
        await actors.report(next, 'refused');
        expect(await read(tablet)).toMatchObject({ markId: permission.id, answer: 'not_me' });
      });

      it('stays when the device that did it is removed, and goes with the account', async () => {
        const laptop = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
        await driver.advance(HOUR);
        const permission = await actors.tied(laptop);
        await actors.use(permission);
        const ben = await actors.person();
        await actors.use(await actors.tied(ben));

        await driver.deleteDevice(ann.accountId, laptop.deviceId);
        expect(await driver.marks(ann.accountId)).toEqual([{ id: permission.id, deviceId: null }]);
        expect(await read(ann)).toMatchObject({
          markId: permission.id,
          deviceId: null,
          byThisDevice: false,
          approvedBefore: true,
        });
        await driver.admin.manageAccountDeletion(ann.accountId, 'purge');
        expect(await driver.marks(ann.accountId)).toEqual([]);
        expect(await driver.notices(ann.accountId)).toEqual([]);
        expect(await driver.marks(ben.accountId)).toHaveLength(1);
      });
    });

    describe('the emails', () => {
      it('is due after 60 seconds without a report, and says that nobody can tell yet', async () => {
        const permission = await actors.tied(ann);
        await actors.use(permission);
        await driver.advance(NOTICE_WAIT_MS - 5000);
        expect(await store.claimNotices(10)).toEqual([]);
        await driver.advance(6000);
        const account = await driver.repo.getAccount(ann.accountId);
        const notices = await store.claimNotices(10);
        expect(notices).toEqual([
          {
            id: permission.id,
            to: account?.email,
            kind: 'unknown',
            at: expect.any(String),
            attempts: 1,
          },
        ]);
        // The time of the use, not of the email: a good minute ago by the clock of the store.
        const age = Date.now() - Date.parse(notices[0]?.at ?? '');
        expect(age).toBeGreaterThan(NOTICE_WAIT_MS - 5000);
        expect(age).toBeLessThan(NOTICE_WAIT_MS + MINUTE);
      });

      it('comes back after growing pauses until it is noted as sent, for more than a day', async () => {
        const permission = await actors.tied(ann);
        await actors.use(permission);
        await actors.report(permission, 'replaced');
        const claim = async () => (await store.claimNotices(10)).map((notice) => notice.attempts);
        expect(await claim()).toEqual([1]);
        expect(await claim()).toEqual([]);
        // 1, 2, 4, 8, 16 and 32 minutes, and then each hour.
        const pauses = [1, 2, 4, 8, 16, 32, 60, 60];
        for (const [index, minutes] of pauses.entries()) {
          await driver.advance(minutes * MINUTE - 5000);
          expect(await claim(), `before pause ${index}`).toEqual([]);
          await driver.advance(6000);
          expect(await claim(), `after pause ${index}`).toEqual([index + 2]);
        }
        for (let hour = 0; hour < 24; hour += 1) {
          await driver.advance(HOUR + 1000);
          expect(await claim()).toHaveLength(1);
        }
        await store.finishNotice(permission.id, 'replaced');
        await driver.advance(2 * HOUR);
        expect(await claim()).toEqual([]);
        expect(await driver.notices(ann.accountId)).toMatchObject([
          { outcome: 'replaced', sentAs: 'replaced' },
        ]);
      });

      it('says what is known when it is claimed, and nothing more after it went out', async () => {
        const permission = await actors.tied(ann);
        await actors.use(permission);
        await driver.advance(NOTICE_WAIT_MS + 1000);
        expect(await store.claimNotices(10)).toMatchObject([{ kind: 'unknown' }]);
        await store.finishNotice(permission.id, 'unknown');
        await store.finishNotice(permission.id, 'replaced'); // too late to change what it said
        await actors.report(permission, 'replaced');
        await driver.advance(2 * HOUR);
        expect(await store.claimNotices(10)).toEqual([]);
        expect(await driver.notices(ann.accountId)).toMatchObject([{ sentAs: 'unknown' }]);
        expect(await actors.stateOf(ann.accountId, permission.id)).toBe('replaced');
      });

      it('takes no more than asked for, oldest first, and gives up after 7 days', async () => {
        const people = [ann, await actors.person(), await actors.person()];
        const ids: string[] = [];
        for (const who of people) {
          const permission = await actors.tied(who);
          await actors.report(permission, 'refused');
          ids.push(permission.id);
          await driver.advance(1000);
        }
        expect(await store.claimNotices(0)).toEqual([]);
        expect((await store.claimNotices(2)).map((notice) => notice.id)).toEqual(ids.slice(0, 2));
        expect((await store.claimNotices(2)).map((notice) => notice.id)).toEqual(ids.slice(2));
        await driver.advance(NOTICE_GIVE_UP_MS);
        expect(await store.claimNotices(10)).toEqual([]);
      });
    });
  });
}
