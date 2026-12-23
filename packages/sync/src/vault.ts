/**
 * The account's vault: one random secret, stored on the relay locked twice, by the passphrase and by
 * the recovery code. Either opens it; neither ever leaves the device.
 */

import { argon2id } from 'hash-wasm';
import { type Bytes, fromBase64, randomBytes, toBase64, utf8 } from './bytes.js';
import { DamagedError, deriveRecoveryKey, open, SECRET_BYTES, seal } from './envelope.js';

/** Fixed here and only compared with what the relay says, so it cannot ask for weaker settings. */
export const KDF = 'argon2id-m65536-t3-p4';
const SALT_BYTES = 16;
export const PASSPHRASE_MIN = 12;

export interface VaultRecord {
  readonly id: string;
  readonly kdf: string;
  readonly salt: string;
  readonly byPassphrase: string;
  readonly byRecovery: string;
}
export interface OpenVault {
  readonly id: string;
  readonly secret: Bytes;
}

/** The passphrase or recovery code does not open this vault. */
export class WrongSecretError extends Error {
  override readonly name = 'WrongSecretError';
}

const passphraseKey = async (passphrase: string, salt: Bytes): Promise<Bytes> =>
  (await argon2id({
    password: utf8(passphrase.normalize('NFKC')),
    salt,
    memorySize: 65_536,
    iterations: 3,
    parallelism: 4,
    hashLength: SECRET_BYTES,
    outputType: 'binary',
  })) as Bytes;

const lockContext = (vaultId: string, by: 'passphrase' | 'recovery'): string =>
  `dayflow-sync/1/lock/${by}/${vaultId}`;

/** Letters and digits that are not mistaken for one another (Crockford base 32). */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 30;
const GROUP = 5;

export const newRecoveryCode = (): string =>
  // 256 is a multiple of 32, so every character is equally likely.
  [...randomBytes(CODE_LENGTH)]
    .map((b) => ALPHABET[b % ALPHABET.length])
    .join('')
    .replace(new RegExp(`.{${GROUP}}(?=.)`, 'g'), '$&-');

/** The code without spaces, dashes or look-alikes; null when it cannot be one. */
export const readRecoveryCode = (typed: string): string | null => {
  const code = typed.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return code.length === CODE_LENGTH && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
};

export const createVault = async (
  passphrase: string,
  recoveryCode: string,
): Promise<{ readonly record: VaultRecord; readonly vault: OpenVault }> => {
  if (passphrase.length < PASSPHRASE_MIN) throw new RangeError('passphrase too short');
  const code = readRecoveryCode(recoveryCode);
  if (code === null) throw new RangeError('invalid recovery code');
  const id = crypto.randomUUID();
  const secret = randomBytes(SECRET_BYTES);
  const salt = randomBytes(SALT_BYTES);
  const lock = (key: Bytes, by: 'passphrase' | 'recovery'): string =>
    toBase64(seal(key, lockContext(id, by), secret));
  return {
    vault: { id, secret },
    record: {
      id,
      kdf: KDF,
      salt: toBase64(salt),
      byPassphrase: lock(await passphraseKey(passphrase, salt), 'passphrase'),
      byRecovery: lock(await deriveRecoveryKey(code, id), 'recovery'),
    },
  };
};

/** Open a vault with whatever the user typed: the recovery code, or else the passphrase. */
export const unlockVault = async (record: VaultRecord, typed: string): Promise<OpenVault> => {
  if (record.kdf !== KDF) throw new DamagedError('unknown key settings');
  const { id } = record;
  const attempt = (key: Bytes, by: 'passphrase' | 'recovery', locked: string): Bytes | null => {
    try {
      return open(key, lockContext(id, by), fromBase64(locked)) as Bytes;
    } catch (err) {
      if (err instanceof DamagedError) return null;
      throw err;
    }
  };
  const code = readRecoveryCode(typed);
  const secret =
    (code === null
      ? null
      : attempt(await deriveRecoveryKey(code, id), 'recovery', record.byRecovery)) ??
    attempt(await passphraseKey(typed, fromBase64(record.salt)), 'passphrase', record.byPassphrase);
  if (secret === null) throw new WrongSecretError();
  return { id, secret };
};
