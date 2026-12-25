import type { MatrixClient } from 'matrix-js-sdk';
import type { CryptoCallbacks } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { SecretStorageKeyDescriptionAesV1 } from 'matrix-js-sdk/lib/secret-storage.js';
import type { KeyBytes } from './recovery-key.js';

/** Hands the recovery key to the SDK while a path runs, and at no other time. In memory only. */
export interface KeyRing {
  readonly callbacks: CryptoCallbacks;
  opens(info: SecretStorageKeyDescriptionAesV1, bytes: KeyBytes): Promise<boolean>;
  during<T>(bytes: KeyBytes, use: () => Promise<T>): Promise<T>;
}

export function createKeyRing(matrix: () => MatrixClient): KeyRing {
  let held: KeyBytes | null = null;
  const opens: KeyRing['opens'] = (info, bytes) => matrix().secretStorage.checkKey(bytes, info);
  return {
    opens,
    callbacks: {
      getSecretStorageKey: async ({ keys }) => {
        for (const [id, info] of Object.entries(keys)) {
          if (held !== null && (await opens(info, held))) return [id, held];
        }
        return null;
      },
    },
    during: async (bytes, use) => {
      held = bytes;
      try {
        return await use();
      } finally {
        held = null;
      }
    },
  };
}
