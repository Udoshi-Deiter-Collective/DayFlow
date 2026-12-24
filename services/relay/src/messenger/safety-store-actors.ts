import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import type { AdminRepository } from '../db/admin-repository.js';
import type { RelayRepository } from '../db/repository.js';
import { DEFAULT_SAFETY, type SafetySettings } from './config.js';
import { newMatrixIdentifiers } from './identifiers.js';
import { type AgeBand, type ContactMethod, ruleTable } from './pair-rules.js';
import { decide } from './policy.js';
import type { SafetyStore } from './safety-store.js';
import type { MatrixDevice, MessengerStore } from './store.js';

/** Test support, not part of the relay: people and what they do, on either safety store. */

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
const LONG_AGO_DAYS = 30;

export const uid = (prefix: string): string => `${prefix}_${randomBytes(8).toString('hex')}`;
export const newToken = (): string => randomBytes(32).toString('hex');
/** Never the messaging name, so that a test can look for it where it must not be. */
export const accountNameOf = (accountId: string): string => `account name of ${accountId}`;

export interface BandHistoryRow {
  readonly oldBand: AgeBand | null;
  readonly newBand: AgeBand;
  readonly adminUsername: string | null;
}

export interface SafetyDriver {
  readonly repo: RelayRepository;
  readonly admin: AdminRepository;
  readonly messenger: MessengerStore;
  /** Stores with different settings share their data. */
  storeWith(settings: SafetySettings): SafetyStore;
  /** A new account, with `accountNameOf` as its name. */
  newAccount(): Promise<string>;
  /** Make the account that much older. */
  age(accountId: string, days: number): Promise<void>;
  /** Let time pass for everything that the safety store holds. */
  advance(ms: number): Promise<void>;
  bandHistory(accountId: string): Promise<readonly BandHistoryRow[]>;
}

/** What the tests of one store have in common. Also used by the race tests on Postgres. */
export function createActors(driver: SafetyDriver) {
  const storeWith = (settings: Partial<SafetySettings> = {}): SafetyStore =>
    driver.storeWith({ ...DEFAULT_SAFETY, minorsEnabled: true, ...settings });
  const store = storeWith();

  const person = async (
    ageBand: AgeBand | null = '18+',
    displayName = uid('name'),
  ): Promise<string> => {
    const account = await driver.newAccount();
    await driver.age(account, LONG_AGO_DAYS);
    if (ageBand) expect(await store.setProfile(account, { ageBand, displayName })).toBe('set');
    return account;
  };
  /** A new invite; returns its token. */
  const invite = async (from: string, kind: ContactMethod = 'code'): Promise<string> => {
    const token = newToken();
    expect(await store.createInvite(from, kind, token)).not.toBeNull();
    return token;
  };
  /** `from` invites, `to` redeems. */
  const request = async (from: string, to: string, kind?: ContactMethod): Promise<string> => {
    const contact = await store.redeemInvite(to, await invite(from, kind));
    if (contact === null) throw new Error('expected a request');
    return contact;
  };
  const connect = async (from: string, to: string, kind?: ContactMethod): Promise<string> => {
    const contact = await request(from, to, kind);
    expect(await store.answerRequest(from, contact, true)).toBe(true);
    return contact;
  };
  const openSession = async (account: string): Promise<MatrixDevice> => {
    const [device, family] = [uid('dev'), uid('fam')];
    await driver.repo.createDevice(account, {
      id: device,
      label: 'Browser',
      platform: 'web',
      approvalStatus: 'approved',
      approvedAt: null,
    });
    await driver.repo.createRefreshSession(account, {
      id: uid('ses'),
      familyId: family,
      deviceId: device,
      tokenHash: uid('hash'),
      expiresAt: new Date(Date.now() + 1000 * DAY),
    });
    const opened = await driver.messenger.openDevice(
      account,
      device,
      family,
      newMatrixIdentifiers(),
      null,
    );
    if (opened.kind !== 'opened') throw new Error(opened.kind);
    return opened.device;
  };
  const nameOf = async (account: string): Promise<string> => (await openSession(account)).localpart;
  /** Whether the policy lets `from` write to `to` in a direct room. */
  const mayWrite = async (from: string, to: string, using = store, isMinorsOn = true) => {
    const [user, other] = [await nameOf(from), await nameOf(to)];
    return decide(
      {
        action: 'send',
        user,
        roomKind: 'direct',
        members: [
          { localpart: user, membership: 'join' },
          { localpart: other, membership: 'join' },
        ],
      },
      await using.policyFacts([user, other]),
      ruleTable(isMinorsOn),
    );
  };
  /** Takes the queued revocations. */
  const ended = async (): Promise<readonly string[]> =>
    (await driver.messenger.claimDue(100, HOUR)).map((r) => r.matrixDeviceId);

  return {
    store,
    storeWith,
    person,
    invite,
    request,
    connect,
    openSession,
    nameOf,
    mayWrite,
    ended,
  };
}
export type Actors = ReturnType<typeof createActors>;
