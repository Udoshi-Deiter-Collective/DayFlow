import { type MatrixClient, MatrixError, Method } from 'matrix-js-sdk';
import type { AESEncryptedSecretStoragePayload } from 'matrix-js-sdk/lib/@types/AESEncryptedSecretStoragePayload.js';
import type { KeyBackupInfo } from 'matrix-js-sdk/lib/crypto-api/keybackup.js';
import type { SecretStorageKeyDescriptionAesV1 } from 'matrix-js-sdk/lib/secret-storage.js';
import { MessengerError } from '../errors.js';

/** The three keys that prove who someone is, and the key of the backup. */
export const SECRETS = [
  'm.cross_signing.master',
  'm.cross_signing.self_signing',
  'm.cross_signing.user_signing',
  'm.megolm_backup.v1',
] as const;
export type SecretName = (typeof SECRETS)[number];

export interface ServerIdentity {
  readonly master: string;
  readonly selfSigning: string;
  readonly userSigning: string;
}

export interface ServerStorage {
  readonly keyId: string;
  readonly info: SecretStorageKeyDescriptionAesV1;
  /** Those that are locked with this key. */
  readonly secrets: ReadonlyMap<SecretName, AESEncryptedSecretStoragePayload>;
}

/** What the server says at this moment. Null means that it certainly has none. */
export interface ServerAnswers {
  /** `incomplete`: a master key without the two others. */
  readonly identity: ServerIdentity | 'incomplete' | null;
  readonly storage: ServerStorage | null;
  readonly backup: KeyBackupInfo | null;
}

type Fields = Readonly<Record<string, unknown>>;
const fields = (value: unknown): Fields =>
  typeof value === 'object' && value !== null ? (value as Fields) : {};

/**
 * The storage key carries the public identity key it was made for as its name. Without that mark
 * nobody can tell, before the recovery key is entered, whether an old storage lies beside a new
 * identity. The mark is public already.
 */
const MARK = 'dayflow:';
export const markOf = (master: string): string => `${MARK}${master}`;

/** Only a clear "not found" of the server means that something is not there (D-32). */
const orAbsent = (error: unknown): null => {
  const isAbsent =
    error instanceof MatrixError && error.httpStatus === 404 && error.errcode === 'M_NOT_FOUND';
  if (isAbsent) return null;
  throw error;
};

export async function askForBackup(matrix: MatrixClient): Promise<KeyBackupInfo | null> {
  const answer = await matrix.http
    .authedRequest<KeyBackupInfo>(Method.Get, '/room_keys/version')
    .catch(orAbsent);
  if (answer !== null && typeof answer.version !== 'string') throw new MessengerError('no_answer');
  return answer;
}

async function askForIdentity(matrix: MatrixClient): Promise<ServerAnswers['identity']> {
  const me = matrix.getSafeUserId();
  const answer = await matrix.http.authedRequest<unknown>(Method.Post, '/keys/query', undefined, {
    device_keys: { [me]: [] },
  });
  // This device has uploaded its keys, so an answer without it is not the whole answer.
  const devices = fields(fields(fields(answer)['device_keys'])[me]);
  if (!(String(matrix.getDeviceId()) in devices)) throw new MessengerError('no_answer');

  const publicKey = (group: string): string | null => {
    const keys = Object.values(fields(fields(fields(fields(answer)[group])[me])['keys']));
    return keys.length === 1 && typeof keys[0] === 'string' ? keys[0] : null;
  };
  const [master, selfSigning, userSigning] = [
    publicKey('master_keys'),
    publicKey('self_signing_keys'),
    publicKey('user_signing_keys'),
  ];
  if (master === null) return null;
  if (selfSigning === null || userSigning === null) return 'incomplete';
  return { master, selfSigning, userSigning };
}

const isLocked = (value: unknown): value is AESEncryptedSecretStoragePayload =>
  ['iv', 'ciphertext', 'mac'].every((name) => typeof fields(value)[name] === 'string');

async function askForStorage(matrix: MatrixClient): Promise<ServerStorage | null> {
  const user = encodeURIComponent(matrix.getSafeUserId());
  const accountData = async (type: string): Promise<Fields> =>
    fields(
      await matrix.http
        .authedRequest<unknown>(
          Method.Get,
          `/user/${user}/account_data/${encodeURIComponent(type)}`,
        )
        .catch(orAbsent),
    );
  const keyId = (await accountData('m.secret_storage.default_key'))['key'];
  if (typeof keyId !== 'string' || keyId === '') return null;
  const info = await accountData(`m.secret_storage.key.${keyId}`);
  if (info['algorithm'] !== 'm.secret_storage.v1.aes-hmac-sha2') return null;

  const locked = await Promise.all(
    SECRETS.map(async (name) => {
      const value = fields((await accountData(name))['encrypted'])[keyId];
      return isLocked(value) ? ([[name, value]] as const) : [];
    }),
  );
  return {
    keyId,
    info: info as unknown as SecretStorageKeyDescriptionAesV1,
    secrets: new Map(locked.flat()),
  };
}

/** Never from what the SDK remembers. Rejects if any answer is missing, refused or incomplete. */
export async function askServer(matrix: MatrixClient): Promise<ServerAnswers> {
  const [identity, storage, backup] = await Promise.all([
    askForIdentity(matrix),
    askForStorage(matrix),
    askForBackup(matrix),
  ]);
  return { identity, storage, backup };
}

/** All four secrets lie in the storage, and it was made for the identity that the server has now. */
export function isComplete({ identity, storage }: ServerAnswers): boolean {
  return (
    identity !== null &&
    identity !== 'incomplete' &&
    storage !== null &&
    storage.info.name === markOf(identity.master) &&
    SECRETS.every((name) => storage.secrets.has(name))
  );
}
