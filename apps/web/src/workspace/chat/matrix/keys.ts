/**
 * The keys that open encrypted messages. The first browser sets them up and backs them up without
 * asking. A recovery key, which nobody has to make, lets another browser open the backup.
 */

import type { MatrixClient } from 'matrix-js-sdk';
import type { CryptoCallbacks } from 'matrix-js-sdk/lib/crypto-api';
import { decodeRecoveryKey } from 'matrix-js-sdk/lib/crypto-api/recovery-key.js';
import type { KeyStatus } from '../transport';

export type KeyClient = Pick<MatrixClient, 'getUserId' | 'getCrypto' | 'secretStorage'>;

type Bytes = Uint8Array<ArrayBuffer>;
type StorageInfo = Parameters<MatrixClient['secretStorage']['checkKey']>[1];

/** Holds the recovery key only while something that needs it runs. */
export function createKeyRing() {
  let held: Bytes | null = null;
  let checkedId: string | undefined;
  const callbacks: CryptoCallbacks = {
    getSecretStorageKey: async ({ keys }) => {
      // A desktop key rotation can leave more than one encrypted entry.
      // The browser must use the exact ID it validated, regardless of order.
      const id = checkedId ?? Object.keys(keys)[0];
      return held && id && Object.hasOwn(keys, id) ? [id, held] : null;
    },
  };
  return {
    callbacks,
    async during<T>(key: Bytes, use: () => Promise<T>, id?: string): Promise<T> {
      checkedId = id;
      held = key;
      try {
        return await use();
      } finally {
        held = null;
        checkedId = undefined;
      }
    },
  };
}

export function createKeys(
  client: KeyClient,
  decode: (text: string) => Bytes = (text) => Uint8Array.from(decodeRecoveryKey(text)),
  ring = createKeyRing(),
) {
  const crypto = () => {
    const found = client.getCrypto();
    if (!found) throw new Error('Encryption is off');
    return found;
  };
  /** Whether a recovery key also brings the signing identity: one made after starting again does not. */
  const bringsIdentity = async (keyId: string): Promise<boolean> => {
    for (const part of ['master', 'self_signing', 'user_signing'] as const) {
      const stored = await client.secretStorage.isStored(`m.cross_signing.${part}`);
      if (!stored?.[keyId]) return false;
    }
    return true;
  };
  const holdsIdentity = async (): Promise<boolean> => {
    const { privateKeysCachedLocally: held } = await crypto().getCrossSigningStatus();
    return held.masterKey && held.selfSigningKey && held.userSigningKey;
  };
  const status = async (): Promise<KeyStatus> => {
    // The key to the backup that is in use now: one to a backup that was replaced opens nothing.
    const holds =
      (await crypto().getSessionBackupPrivateKey()) !== null &&
      (await crypto().getActiveSessionBackupVersion()) !== null;
    const isSaved = await client.secretStorage.hasKey();
    if (holds) return isSaved ? 'saved' : 'unsaved';
    return isSaved ? 'locked' : 'elsewhere';
  };

  return {
    status,

    /** Creates only what the server does not have: anything it has may be another browser's. */
    async prepare(): Promise<void> {
      const me = client.getUserId() ?? '';
      if (!(await crypto().userHasCrossSigningKeys(me, true))) {
        await crypto().bootstrapCrossSigning({
          authUploadDeviceSigningKeys: async (upload) => {
            await upload(null);
          },
        });
      }
      // A reset deletes every backup there is, so only where there is none.
      if ((await holdsIdentity()) && (await crypto().getKeyBackupInfo()) === null) {
        await crypto().resetKeyBackup();
      }
      await crypto().checkKeyBackupAndEnable();
    },

    /** A new recovery key, which replaces one saved before. Only where the keys are. */
    async saveRecoveryKey(): Promise<string> {
      const now = await status();
      if (now !== 'saved' && now !== 'unsaved')
        throw new Error('This browser does not hold the keys');
      const made = await crypto().createRecoveryKeyFromPassphrase();
      const text = made.encodedPrivateKey;
      if (!text) throw new Error('No recovery key was made');
      await ring.during(made.privateKey, () =>
        crypto().bootstrapSecretStorage({
          setupNewSecretStorage: true,
          createSecretStorageKey: async () => made,
        }),
      );
      return text;
    },

    /**
     * For someone who has neither the keys nor the recovery key: a new backup, which what this
     * browser can read goes into. The old one is removed, with what only it held. The signing
     * identity stays: replacing that takes proof of who one is.
     */
    async startAgain(): Promise<void> {
      // The old recovery key opens nothing any more, and the new backup must not be written to it.
      await client.secretStorage.setDefaultKeyId(null);
      await crypto().resetKeyBackup();
      await crypto().checkKeyBackupAndEnable();
    },

    /** False: that is not the recovery key. */
    async unlock(text: string): Promise<boolean> {
      let key: Bytes;
      try {
        key = decode(text.trim());
      } catch {
        return false;
      }
      const stored = await client.secretStorage.getKey();
      if (!stored) return false;
      if (!(await client.secretStorage.checkKey(key, stored[1] as StorageInfo))) return false;
      await ring.during(
        key,
        async () => {
          // Signs this browser with the identity that is there. It must not make another, which it
          // would try to where the key does not bring one.
          if (await bringsIdentity(stored[0])) {
            await crypto().bootstrapCrossSigning({
              authUploadDeviceSigningKeys: async () => {
                throw new Error('The identity must not be replaced');
              },
            });
          }
          await crypto().loadSessionBackupPrivateKeyFromSecretStorage();
          await crypto().checkKeyBackupAndEnable();
          await crypto().restoreKeyBackup();
        },
        stored[0],
      );
      return true;
    },
  };
}
