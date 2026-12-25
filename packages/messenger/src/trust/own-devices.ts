import type { MatrixClient } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { MessengerTrust, OwnDevice } from '../contract.js';

export interface OwnDevicesOptions {
  readonly matrix: Pick<MatrixClient, 'getSafeUserId' | 'getDeviceId'>;
  readonly crypto: CryptoApi;
}

/**
 * My devices that have keys on the server, from a fresh answer. `confirmed` needs both marks: the
 * identity signed the device, and this device knows that identity to be mine. Without an answer
 * there is no list, so that a device that was added in the meantime never goes unseen.
 */
export function createOwnDevices({
  matrix,
  crypto,
}: OwnDevicesOptions): MessengerTrust['ownDevices'] {
  const look = async (): Promise<readonly OwnDevice[] | null> => {
    const me = matrix.getSafeUserId();
    const here = matrix.getDeviceId();
    // For my own user the SDK asks the server every time, and throws without an answer.
    await crypto.userHasCrossSigningKeys(me, true);
    const ids = (await crypto.getUserDeviceInfo([me], true)).get(me)?.keys();
    if (ids === undefined) return null;
    const listed = await Promise.all(
      [...ids].map(async (matrixDeviceId): Promise<OwnDevice> => {
        const status = await crypto.getDeviceVerificationStatus(me, matrixDeviceId);
        const signed = status?.signedByOwner === true;
        return {
          ...{ matrixDeviceId, isThisDevice: matrixDeviceId === here, signed },
          confirmed: signed && status?.crossSigningVerified === true,
        };
      }),
    );
    return [...listed].sort(
      (a, b) =>
        Number(b.isThisDevice) - Number(a.isThisDevice) ||
        (a.matrixDeviceId < b.matrixDeviceId ? -1 : 1),
    );
  };
  return () => look().catch(() => null);
}
