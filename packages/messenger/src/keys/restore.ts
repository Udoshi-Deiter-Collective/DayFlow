import type { MatrixClient } from 'matrix-js-sdk';
import { type CryptoApi, ImportRoomKeyStage } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { KeyProblem, Progress } from '../contract.js';
import { MessengerError } from '../errors.js';
import { refuseNewIdentity } from './identity.js';
import { findOut, isDeviceSigned } from './inspect.js';
import type { KeyRing } from './key-ring.js';
import type { KeyBytes } from './recovery-key.js';
import { askForBackup } from './server-answers.js';

export interface RestoreDeps {
  readonly matrix: MatrixClient;
  readonly crypto: CryptoApi;
  readonly ring: KeyRing;
}

/** `partly`: this browser could not store some keys. Another try may help. */
export type Fetched = 'restored' | 'partly';

/**
 * Whether the key fits, without any change. Rejects if an answer is missing. A setup that is not
 * complete has nothing that this key could open.
 */
export async function problemWith(
  { matrix, crypto, ring }: RestoreDeps,
  key: KeyBytes,
): Promise<KeyProblem | null> {
  const { state, answers } = await findOut(matrix, crypto);
  if (state.kind !== 'complete' || answers.storage === null) return { kind: 'no_answer' };
  return (await ring.opens(answers.storage.info, key)) ? null : { kind: 'wrong_key' };
}

/** Brings the identity keys here and signs this device. */
export async function confirmDevice(
  { matrix, crypto, ring }: RestoreDeps,
  key: KeyBytes,
): Promise<void> {
  await ring.during(key, async () => {
    const { holdsKeys } = await findOut(matrix, crypto);
    if (holdsKeys) {
      if (!(await isDeviceSigned(matrix, crypto))) {
        await crypto.crossSignDevice(matrix.getDeviceId() ?? '');
      }
    } else {
      // Where the SDK finds no stored keys it would replace the person's identity.
      await crypto.bootstrapCrossSigning({ authUploadDeviceSigningKeys: refuseNewIdentity });
    }
    // The SDK remembers which backup it saw last.
    await crypto.checkKeyBackupAndEnable();
    const { answers } = await findOut(matrix, crypto);
    if (answers.backup !== null) {
      await crypto.loadSessionBackupPrivateKeyFromSecretStorage();
      await crypto.checkKeyBackupAndEnable();
    }
  });
  if (!(await isDeviceSigned(matrix, crypto))) throw new MessengerError('no_answer');
}

/** `unopenable`: entries of this version that the right key cannot open, if all else came back. */
export interface FetchedBackup {
  readonly kind: Fetched;
  readonly version: string | null;
  readonly unopenable: number;
}

/** Fetches the backup. Needs no recovery key: `confirmDevice` has stored the key of the backup. */
export async function fetchBackup(
  { matrix, crypto }: RestoreDeps,
  onProgress: Progress,
): Promise<FetchedBackup> {
  onProgress(null);
  const onServer = await askForBackup(matrix);
  if (onServer === null) return { kind: 'restored', version: null, unopenable: 0 };
  const active = await crypto.getActiveSessionBackupVersion();
  if (active !== onServer.version) throw new MessengerError('no_answer');
  let failures = 0;
  const { total, imported } = await crypto.restoreKeyBackup({
    progressCallback: (progress) => {
      if (progress.stage !== ImportRoomKeyStage.LoadKeys) return;
      failures = progress.failures;
      const done = progress.successes + progress.failures;
      onProgress(progress.total === 0 ? 100 : Math.round((done / progress.total) * 100));
    },
  });
  // Entries that the right key cannot open are no failures here: nobody can open them.
  return {
    kind: failures === 0 ? 'restored' : 'partly',
    version: active,
    unopenable: Math.max(0, total - imported - failures),
  };
}
