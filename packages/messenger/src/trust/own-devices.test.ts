import type { MatrixClient } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { createOwnDevices } from './own-devices.js';

const ME = '@ann:t';
const HERE = 'HERE';
type Status = { readonly signedByOwner: boolean; readonly crossSigningVerified: boolean } | null;
let devices: Readonly<Record<string, Status>> = {};
let broken: 'query' | 'list' | 'status' | null = null;
let isListed = true;
const calls: string[] = [];

const crypto = {
  userHasCrossSigningKeys: async (userId: string, fresh: boolean) => {
    calls.push(`query ${userId} ${fresh}`);
    if (broken === 'query') throw new Error('no answer');
    return true;
  },
  getUserDeviceInfo: async (userIds: readonly string[]) => {
    calls.push(`list ${userIds.join()}`);
    if (broken === 'list') throw new Error('no answer');
    return new Map(isListed ? [[ME, new Map(Object.keys(devices).map((id) => [id, {}]))]] : []);
  },
  getDeviceVerificationStatus: async (userId: string, id: string) => {
    if (broken === 'status' || userId !== ME) throw new Error('no answer');
    return devices[id] ?? null;
  },
} as unknown as CryptoApi;
const ownDevices = createOwnDevices({
  matrix: { getSafeUserId: () => ME, getDeviceId: () => HERE } as unknown as Pick<
    MatrixClient,
    'getSafeUserId' | 'getDeviceId'
  >,
  crypto,
});

const SIGNED = { signedByOwner: true, crossSigningVerified: true };
const NAMED = { signedByOwner: true, crossSigningVerified: false };
const UNSIGNED = { signedByOwner: false, crossSigningVerified: false };

beforeEach(() => {
  [devices, broken, isListed] = [{}, null, true];
  calls.length = 0;
});

describe('my own devices and their trust', () => {
  it('asks the server first, every time, and lists this device first', async () => {
    devices = { OTHER: SIGNED, [HERE]: SIGNED, THIRD: UNSIGNED };
    const expected = [
      { matrixDeviceId: HERE, isThisDevice: true, confirmed: true, signed: true },
      { matrixDeviceId: 'OTHER', isThisDevice: false, confirmed: true, signed: true },
      { matrixDeviceId: 'THIRD', isThisDevice: false, confirmed: false, signed: false },
    ];
    expect(await ownDevices()).toEqual(expected);
    expect(await ownDevices()).toEqual(expected);
    expect(calls).toEqual([`query ${ME} true`, `list ${ME}`, `query ${ME} true`, `list ${ME}`]);
  });

  it('calls nothing confirmed on a device that does not hold the identity that signed', async () => {
    // A new browser without the keys: the server names an identity, and this device cannot know
    // that it is mine. Signed is enough to offer a comparison, and never to say "Confirmed".
    devices = { [HERE]: UNSIGNED, OTHER: NAMED };
    expect(await ownDevices()).toEqual([
      { matrixDeviceId: HERE, isThisDevice: true, confirmed: false, signed: false },
      { matrixDeviceId: 'OTHER', isThisDevice: false, confirmed: false, signed: true },
    ]);
  });

  it('never calls a device confirmed that only one of the two marks speaks for', async () => {
    devices = { ODD: { signedByOwner: false, crossSigningVerified: true }, GONE: null };
    expect(await ownDevices()).toEqual([
      { matrixDeviceId: 'GONE', isThisDevice: false, confirmed: false, signed: false },
      { matrixDeviceId: 'ODD', isThisDevice: false, confirmed: false, signed: false },
    ]);
  });

  it.each(['query', 'list', 'status'] as const)(
    'says null, not an empty list, when %s gets no answer',
    async (step) => {
      devices = { [HERE]: SIGNED, OTHER: SIGNED };
      broken = step;
      expect(await ownDevices()).toBeNull();
    },
  );

  it('says null when the answer does not name me', async () => {
    devices = { [HERE]: SIGNED };
    isListed = false;
    expect(await ownDevices()).toBeNull();
  });
});
