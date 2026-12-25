import type { MatrixClient } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import decryptSecret from 'matrix-js-sdk/lib/utils/decryptAESSecretStorageItem.js';
import { isDeviceSigned } from './inspect.js';
import type { KeyBytes } from './recovery-key.js';
import { askServer, isComplete, SECRETS } from './server-answers.js';

const WAIT_MS = 10_000;
const PAUSE_MS = 250;

/** The SDK reads this from its last sync, which can be a moment behind the server. */
async function isStorageReady(crypto: CryptoApi): Promise<boolean> {
  const end = performance.now() + WAIT_MS;
  while (!(await crypto.isSecretStorageReady())) {
    if (performance.now() > end) return false;
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
  return true;
}

const withoutPadding = (base64: string): string => base64.replace(/=+$/, '');
const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

/**
 * The one test that decides whether a path is done (D-28, D-32): this recovery key opens all four
 * secrets as they lie on the server now, they are the ones this device uses, and the device is
 * signed. Rejects if an answer is missing.
 */
export async function passesSuccessTest(
  matrix: MatrixClient,
  crypto: CryptoApi,
  key: KeyBytes,
): Promise<boolean> {
  const answers = await askServer(matrix);
  const { storage, backup } = answers;
  if (!isComplete(answers) || storage === null || backup === null) return false;

  const opened = await Promise.all(
    SECRETS.map(async (name) => {
      const locked = storage.secrets.get(name);
      return locked === undefined ? null : decryptSecret(locked, key, name).catch(() => null);
    }),
  );
  const bundle = await crypto.exportSecretsBundle?.().catch(() => undefined);
  const backupKey = await crypto.getSessionBackupPrivateKey();
  if (bundle === undefined || backupKey === null) return false;
  const inUse = [
    bundle.cross_signing.master_key,
    bundle.cross_signing.self_signing_key,
    bundle.cross_signing.user_signing_key,
    base64(backupKey),
  ];
  const areSame = inUse.every((secret, i) => {
    const found = opened[i];
    return typeof found === 'string' && withoutPadding(found) === withoutPadding(secret);
  });
  if (!areSame || !(await crypto.isKeyBackupTrusted(backup)).matchesDecryptionKey) return false;
  return (await isDeviceSigned(matrix, crypto)) && (await isStorageReady(crypto));
}
