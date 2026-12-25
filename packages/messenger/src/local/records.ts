import type { NewKeyReason, PublicMarks } from '../contract.js';
import { MessengerError } from '../errors.js';
import type { WrappedKey } from './store-key.js';

/** Checks for what this browser stored. No Zod here: this entry is loaded at every start. */

export interface StoredDevice {
  readonly userId: string;
  readonly deviceId: string;
  /** Prefix of this device's encryption databases. */
  readonly prefix: string;
}

/** Which change of the keys is running. Holds public marks only, never a recovery key. */
export interface ResultRecord {
  readonly path: 'setup' | 'new_key' | 'start_again';
  readonly reason: NewKeyReason | null;
  readonly startedAt: number;
  readonly before: PublicMarks;
}

export interface StoreEntry extends StoredDevice {
  readonly scope: string;
  readonly addedAt: number;
  /** False after a mismatch: kept until its messages were rescued (D-06). */
  readonly current: boolean;
  /** When the sign-in ended without certainty, or null (D-33). */
  readonly endedAt: number | null;
  readonly wrapped: WrappedKey;
}

type Check = (value: unknown) => boolean;
const isText: Check = (v) => typeof v === 'string' && v !== '';
const isTime: Check = (v) => typeof v === 'number' && Number.isFinite(v);
const orNull =
  (check: Check): Check =>
  (v) =>
    v === null || check(v);
const oneOf =
  (...allowed: readonly unknown[]): Check =>
  (v) =>
    allowed.includes(v);

/** Exactly these fields: an unknown one is refused, so that no secret can slip into a record. */
const shape =
  (fields: Readonly<Record<string, Check>>): Check =>
  (v) =>
    typeof v === 'object' &&
    v !== null &&
    Object.keys(v).length === Object.keys(fields).length &&
    Object.entries(fields).every(([name, check]) => check((v as Record<string, unknown>)[name]));

const isResultRecord = shape({
  path: oneOf('setup', 'new_key', 'start_again'),
  reason: oneOf('lost', 'seen', 'no_backup', null),
  startedAt: isTime,
  before: shape({
    storageKeyId: orNull(isText),
    identityKey: orNull(isText),
    backupVersion: orNull(isText),
  }),
});

const isStoreEntry = shape({
  scope: isText,
  userId: isText,
  deviceId: isText,
  prefix: isText,
  addedAt: isTime,
  current: oneOf(true, false),
  endedAt: orNull(isTime),
  wrapped: shape({
    key: (v) => typeof v === 'object' && v !== null,
    iv: (v) => ArrayBuffer.isView(v),
    data: (v) => typeof v === 'object' && v !== null,
  }),
});

const read =
  <T>(check: Check) =>
  (value: unknown): T => {
    if (!check(value)) throw new MessengerError('local_record_unreadable');
    return value as T;
  };

export const readResultRecord = read<ResultRecord>(isResultRecord);
export const readStoreEntry = read<StoreEntry>(isStoreEntry);
/** A chosen sign-out that has not been finished. */
export interface SignOutMark {
  readonly scope: string;
  readonly at: number;
  /** The sign-in is over for certain, so everything of this account has to go. */
  readonly isCertain: boolean;
}
export const readSignOutMark = read<SignOutMark>(
  shape({ scope: isText, at: isTime, isCertain: oneOf(true, false) }),
);
