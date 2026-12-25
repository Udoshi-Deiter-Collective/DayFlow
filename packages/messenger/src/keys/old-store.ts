import { createClient, MemoryStore } from 'matrix-js-sdk';
import type { IMegolmSessionData } from 'matrix-js-sdk/lib/@types/crypto.js';
import { MessengerError } from '../errors.js';
import { cryptoDatabases, existingDatabases } from '../local/databases.js';
import type { StoredDevice } from '../local/records.js';
import { silentLogger } from '../session/silent-loggers.js';

/**
 * Reads the message keys out of the store of an earlier device (D-06). It is opened with that
 * device's own ID, and without any way to the network: the server no longer knows that device.
 */
export async function readOldStore(
  { userId, deviceId, prefix }: StoredDevice,
  storageKey: Uint8Array<ArrayBuffer>,
): Promise<readonly IMegolmSessionData[]> {
  const existing = await existingDatabases();
  // The SDK would make a missing store anew, and an empty one looks like nothing was lost.
  if (!cryptoDatabases(prefix).every((name) => existing.has(name))) {
    throw new MessengerError('local_record_unreadable');
  }
  const matrix = createClient({
    baseUrl: 'https://offline.invalid',
    userId,
    deviceId,
    fetchFn: async () => {
      throw new MessengerError('path_not_allowed');
    },
    logger: silentLogger,
    disableVoip: true,
    store: new MemoryStore(),
  });
  try {
    await matrix.initRustCrypto({ cryptoDatabasePrefix: prefix, storageKey });
    const crypto = matrix.getCrypto();
    if (crypto === undefined) throw new MessengerError('no_encryption');
    return await crypto.exportRoomKeys();
  } finally {
    matrix.stopClient();
  }
}
