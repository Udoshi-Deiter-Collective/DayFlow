import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { decodeRecoveryKey } from 'matrix-js-sdk/lib/crypto-api/recovery-key.js';
import type { KeyDraft, KeyProblem, PreparedKey } from '../contract.js';
import { MessengerError } from '../errors.js';

export type KeyBytes = Uint8Array<ArrayBuffer>;

/** 32 random bytes with a prefix and a check character always have this length. */
const KEY_LENGTH = 48;
const CONFIRMED_LENGTH = 8;
const SYNC_CODE = /^\S{5}(\s+\S{5}){5}$/;

const compact = (text: string): string => text.replace(/\s+/g, '');

/** Nothing that prints, copies or stores this object gets at the key. */
class HeldKey implements PreparedKey {
  readonly kind = 'prepared_key';
  readonly #bytes: KeyBytes;
  #isConfirmed = false;

  constructor(bytes: KeyBytes) {
    this.#bytes = bytes;
  }
  static confirm(key: HeldKey): void {
    key.#isConfirmed = true;
  }
  static read(key: PreparedKey): KeyBytes | null {
    return key instanceof HeldKey && key.#isConfirmed ? key.#bytes : null;
  }
  toString(): string {
    return '[recovery key]';
  }
  toJSON(): string {
    return '[recovery key]';
  }
}

/** The key itself, or null if the person has not confirmed it (D-10). */
export const confirmedKey = (key: PreparedKey): KeyBytes | null => HeldKey.read(key);

/** Local only: nothing reaches the server. */
export async function prepareKey(
  crypto: Pick<CryptoApi, 'createRecoveryKeyFromPassphrase'>,
): Promise<KeyDraft> {
  const { privateKey, encodedPrivateKey: text } = await crypto.createRecoveryKeyFromPassphrase();
  if (text === undefined || compact(text).length !== KEY_LENGTH) {
    throw new MessengerError('no_encryption');
  }
  const prepared = new HeldKey(privateKey);
  const end = compact(text).slice(-CONFIRMED_LENGTH);
  return {
    text,
    prepared,
    confirms: (lastTwoGroups) => {
      const isRight = compact(lastTwoGroups) === end;
      if (isRight) HeldKey.confirm(prepared);
      return isRight;
    },
  };
}

export type ReadText =
  | { readonly kind: 'key'; readonly bytes: KeyBytes }
  | { readonly kind: 'problem'; readonly problem: KeyProblem };

export function readKeyText(text: string): ReadText {
  if (SYNC_CODE.test(text.trim().replace(/-/g, ' '))) {
    return { kind: 'problem', problem: { kind: 'sync_code' } };
  }
  const key = compact(text);
  if (key.length !== KEY_LENGTH) {
    return { kind: 'problem', problem: { kind: 'length', found: key.length } };
  }
  try {
    return { kind: 'key', bytes: Uint8Array.from(decodeRecoveryKey(key)) };
  } catch {
    return { kind: 'problem', problem: { kind: 'typo' } };
  }
}
