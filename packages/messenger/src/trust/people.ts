import type { MatrixClient } from 'matrix-js-sdk';
import { type CryptoApi, CryptoEvent } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { ChatStore } from '../chat/chat-store.js';
import type { MessengerTrust, PersonTrust } from '../contract.js';
import { createObservable, type Observable } from '../observable.js';

/**
 * What can be said about the devices and the identity of others. Everything comes from signed keys,
 * so an answer that fails or stays away never looks like a change.
 */
export interface People extends Pick<MessengerTrust, 'person' | 'sendWithoutChecking'> {
  /** Asks the encryption store again. Before every message, so that no change is missed. */
  refresh(userIds: readonly string[]): Promise<void>;
  /** Was compared once, and nobody has said since that the new identity is fine. */
  mustBeChecked(userId: string): boolean;
}

export interface PeopleOptions {
  readonly matrix: Pick<MatrixClient, 'on'>;
  readonly crypto: CryptoApi;
  readonly chat: Pick<ChatStore, 'get' | 'put'>;
  readonly now: () => number;
  readonly onChange: () => void;
}

/** The identity that this device saw last, and since when it is another than the one before. */
interface Seen {
  readonly identity: string;
  readonly changedAt: number | null;
}
const readSeen = (value: unknown): Seen | null =>
  typeof (value as Seen | null | undefined)?.identity === 'string' ? (value as Seen) : null;

export function createPeople({ matrix, crypto, chat, now, onChange }: PeopleOptions): People {
  const known = new Map<string, Observable<PersonTrust>>();
  const nothing = (userId: string): PersonTrust => ({
    ...{ userId, confirmed: false, changedAfterConfirmed: false },
    ...{ changedAt: null, hasUnconfirmedDevice: false },
  });

  const changedAt = async (userId: string): Promise<number | null> => {
    const seen = readSeen(chat.get('person', userId));
    const keys = await crypto.getUserCrossSigningKeys(userId);
    const identity = Object.values(keys?.master_key?.keys ?? {})[0];
    if (identity === undefined || identity === seen?.identity) return seen?.changedAt ?? null;
    const changed = seen === null ? null : now();
    await chat.put('person', userId, { identity, changedAt: changed } satisfies Seen);
    return changed;
  };
  const hasUnconfirmedDevice = async (userId: string): Promise<boolean> => {
    const devices = (await crypto.getUserDeviceInfo([userId])).get(userId);
    const statuses = await Promise.all(
      [...(devices?.keys() ?? [])].map((id) => crypto.getDeviceVerificationStatus(userId, id)),
    );
    return statuses.some((status) => status !== null && !status.signedByOwner);
  };
  const look = async (userId: string): Promise<void> => {
    const status = await crypto.getUserVerificationStatus(userId);
    const confirmed = status.isCrossSigningVerified();
    person(userId).set({
      ...{ userId, confirmed },
      changedAfterConfirmed: !confirmed && status.wasCrossSigningVerified(),
      changedAt: await changedAt(userId),
      hasUnconfirmedDevice: await hasUnconfirmedDevice(userId),
    });
  };
  /** One look after the other, so that an old answer never replaces a newer one. */
  const queues = new Map<string, Promise<void>>();
  const refreshOne = (userId: string): Promise<void> => {
    const result = (queues.get(userId) ?? Promise.resolve()).then(() => look(userId));
    queues.set(
      userId,
      result.catch(() => undefined),
    );
    return result;
  };
  const person = (userId: string): Observable<PersonTrust> => {
    const existing = known.get(userId);
    if (existing !== undefined) return existing;
    const made = createObservable(nothing(userId));
    known.set(userId, made);
    made.subscribe(onChange);
    void refreshOne(userId).catch(() => undefined);
    return made;
  };
  const refreshKnown = (userIds: readonly string[]): void => {
    for (const userId of userIds) {
      if (known.has(userId)) void refreshOne(userId).catch(() => undefined);
    }
  };
  matrix.on(CryptoEvent.UserTrustStatusChanged, (userId) => refreshKnown([userId]));
  matrix.on(CryptoEvent.DevicesUpdated, (userIds) => refreshKnown(userIds));

  return {
    person,
    refresh: async (userIds) => void (await Promise.all(userIds.map(refreshOne))),
    mustBeChecked: (userId) => person(userId).getSnapshot().changedAfterConfirmed,
    sendWithoutChecking: async (userId) => {
      // From here on the person counts as never compared.
      await crypto.withdrawVerificationRequirement(userId);
      await crypto.pinCurrentUserIdentity(userId);
      await refreshOne(userId);
    },
  };
}
