/**
 * Encrypts one change or one file with XChaCha20-Poly1305.
 *
 * Layout: version byte, 24-byte random nonce, ciphertext with its 16-byte tag. The additional data
 * names the vault, the kind and the tag, so a ciphertext put in another's place fails to open.
 */

import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { type Bytes, concat, randomBytes, text, toHex, utf8 } from './bytes.js';

const VERSION = 1;
const NONCE_BYTES = 24;
const TAG_BYTES = 16;
export const SECRET_BYTES = 32;

/** Something from the relay is not what this vault's devices wrote. */
export class DamagedError extends Error {
  override readonly name = 'DamagedError';
}

export interface VaultKeys {
  readonly vaultId: string;
  readonly changes: Bytes;
  readonly files: Bytes;
  readonly names: CryptoKey;
}

const derive = async (secret: Bytes, info: string): Promise<Bytes> => {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const params = { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8(info) };
  return new Uint8Array(await crypto.subtle.deriveBits(params, key, SECRET_BYTES * 8));
};

export const openKeys = async (vaultId: string, secret: Bytes): Promise<VaultKeys> => {
  const key = (use: string): Promise<Bytes> => derive(secret, `dayflow-sync/1/${use}/${vaultId}`);
  const [changes, files, names] = [await key('changes'), await key('files'), await key('names')];
  const hmac = { name: 'HMAC', hash: 'SHA-256' };
  return {
    vaultId,
    changes,
    files,
    names: await crypto.subtle.importKey('raw', names, hmac, false, ['sign']),
  };
};

/** Derive the key that locks the vault secret under a recovery code. */
export const deriveRecoveryKey = (code: string, vaultId: string): Promise<Bytes> =>
  derive(utf8(code), `dayflow-sync/1/recovery/${vaultId}`);

export const seal = (key: Bytes, context: string, plain: Uint8Array): Bytes => {
  const nonce = randomBytes(NONCE_BYTES);
  const sealed = xchacha20poly1305(key, nonce, utf8(context)).encrypt(plain);
  return concat(Uint8Array.of(VERSION), nonce, sealed);
};

export const open = (key: Bytes, context: string, data: Uint8Array): Uint8Array => {
  if (data.length < 1 + NONCE_BYTES + TAG_BYTES || data[0] !== VERSION) {
    throw new DamagedError('unknown encryption format');
  }
  const nonce = data.subarray(1, 1 + NONCE_BYTES);
  try {
    return xchacha20poly1305(key, nonce, utf8(context)).decrypt(data.subarray(1 + NONCE_BYTES));
  } catch {
    throw new DamagedError('verification failed');
  }
};

/** What the relay sees instead of a document or file id. */
export const nameTag = async (keys: VaultKeys, kind: 'doc' | 'file', id: string): Promise<string> =>
  toHex(new Uint8Array(await crypto.subtle.sign('HMAC', keys.names, utf8(`${kind}:${id}`))));

const context = (keys: VaultKeys, kind: 'doc' | 'file', tag: string): string =>
  `dayflow-sync/1/${kind}/${keys.vaultId}/${tag}`;

/** A header and a payload in one block: two length bytes, the header, the payload. */
const pack = (header: Bytes, payload: Uint8Array): Bytes => {
  if (header.length > 0xffff) throw new RangeError('header too long');
  return concat(Uint8Array.of(header.length >> 8, header.length & 0xff), header, payload);
};
const unpack = (block: Uint8Array): { readonly header: string; readonly payload: Uint8Array } => {
  const end = 2 + (((block[0] ?? 0) << 8) | (block[1] ?? 0));
  if (block.length < end) throw new DamagedError('truncated block');
  return { header: text(block.subarray(2, end)), payload: block.subarray(end) };
};

export interface SealedChange {
  readonly doc: string;
  readonly data: Bytes;
}
export const sealChange = async (
  keys: VaultKeys,
  docId: string,
  update: Uint8Array,
): Promise<SealedChange> => {
  const doc = await nameTag(keys, 'doc', docId);
  return { doc, data: seal(keys.changes, context(keys, 'doc', doc), pack(utf8(docId), update)) };
};
export const openChange = (
  keys: VaultKeys,
  { doc, data }: { readonly doc: string; readonly data: Uint8Array },
): { readonly docId: string; readonly update: Uint8Array } => {
  const { header, payload } = unpack(open(keys.changes, context(keys, 'doc', doc), data));
  return { docId: header, update: payload };
};

export interface FileDetails {
  readonly name: string;
  readonly type: string;
}
export const sealFile = async (
  keys: VaultKeys,
  id: string,
  { name, type }: FileDetails,
  bytes: Uint8Array,
): Promise<{ readonly tag: string; readonly data: Bytes }> => {
  const tag = await nameTag(keys, 'file', id);
  const block = pack(utf8(JSON.stringify({ name, type })), bytes);
  return { tag, data: seal(keys.files, context(keys, 'file', tag), block) };
};
export const openFile = (
  keys: VaultKeys,
  tag: string,
  data: Uint8Array,
): FileDetails & { readonly bytes: Uint8Array } => {
  const { header, payload } = unpack(open(keys.files, context(keys, 'file', tag), data));
  const { name, type } = JSON.parse(header) as Partial<FileDetails>;
  if (typeof name !== 'string' || typeof type !== 'string') throw new DamagedError('file details');
  return { name, type, bytes: payload };
};
