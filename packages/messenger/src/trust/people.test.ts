import type { MatrixClient } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPeople } from './people.js';

const BEN = '@ben:t';
const stored = new Map<string, unknown>();
let identity: string | null = 'one';
let isVerified = false;
let wasVerified = false;
let devices: Readonly<Record<string, boolean>> = {};
let isBroken = false;
const calls: string[] = [];

const crypto = {
  getUserVerificationStatus: async () => {
    if (isBroken) throw new Error('no answer');
    return { isCrossSigningVerified: () => isVerified, wasCrossSigningVerified: () => wasVerified };
  },
  getUserCrossSigningKeys: async () =>
    identity === null ? null : { master_key: { keys: { [`ed25519:${identity}`]: identity } } },
  getUserDeviceInfo: async () =>
    new Map([[BEN, new Map(Object.keys(devices).map((d) => [d, {}]))]]),
  getDeviceVerificationStatus: async (_user: string, id: string) => ({
    signedByOwner: devices[id] === true,
  }),
  withdrawVerificationRequirement: async () => {
    calls.push('withdraw');
    wasVerified = false;
  },
  pinCurrentUserIdentity: async () => void calls.push('pin'),
} as unknown as CryptoApi;
const open = (time = 100) =>
  createPeople({
    matrix: { on: () => undefined } as unknown as Pick<MatrixClient, 'on'>,
    crypto,
    chat: {
      get: (_kind, id) => stored.get(id),
      put: async (_kind, id, value) => void stored.set(id, value),
    },
    now: () => time,
    onChange: () => undefined,
  });

beforeEach(() => {
  stored.clear();
  [identity, isVerified, wasVerified, devices, isBroken] = ['one', false, false, {}, false];
  calls.length = 0;
});

describe('what is known about a person', () => {
  it('names a change of identity with its time, but only somebody compared must be checked', async () => {
    const people = open(100);
    await people.refresh([BEN]);
    expect(people.person(BEN).getSnapshot()).toMatchObject({ changedAt: null });
    identity = 'two';
    await people.refresh([BEN]);
    expect(people.person(BEN).getSnapshot()).toMatchObject({ changedAt: 100 });
    expect(people.mustBeChecked(BEN)).toBe(false);

    wasVerified = true;
    const later = open(900);
    await later.refresh([BEN]);
    expect(later.person(BEN).getSnapshot()).toMatchObject({
      ...{ changedAt: 100, changedAfterConfirmed: true, confirmed: false },
    });
    expect(later.mustBeChecked(BEN)).toBe(true);
    await later.sendWithoutChecking(BEN);
    expect(calls).toEqual(['withdraw', 'pin']);
    expect(later.mustBeChecked(BEN)).toBe(false);
  });

  it('does not take a missing answer for a change', async () => {
    const people = open();
    await people.refresh([BEN]);
    identity = null;
    await people.refresh([BEN]);
    isBroken = true;
    await expect(people.refresh([BEN])).rejects.toThrow();
    expect(people.person(BEN).getSnapshot()).toMatchObject({
      ...{ changedAt: null, changedAfterConfirmed: false },
    });
  });

  it('shows a device that its owner has not confirmed', async () => {
    devices = { A: true, B: false };
    const people = open();
    await people.refresh([BEN]);
    expect(people.person(BEN).getSnapshot().hasUnconfirmedDevice).toBe(true);
    devices = { A: true, B: true };
    await people.refresh([BEN]);
    expect(people.person(BEN).getSnapshot().hasUnconfirmedDevice).toBe(false);
  });
});
