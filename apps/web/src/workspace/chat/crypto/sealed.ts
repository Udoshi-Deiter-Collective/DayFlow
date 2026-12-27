/** What an encrypted message says about a file, so that the file can be fetched and opened. */

import { CHUNK_BYTES } from './files';

/** The field of the message's content. */
export const SEALED_KEY = 'my.dayflow.file';

export interface SealedRef {
  /** The relay's name for the sealed bytes. */
  readonly id: string;
  readonly name: string;
  readonly mime: string;
  /** Plain length. */
  readonly size: number;
  readonly chunk: number;
  /** The file's key, base64. */
  readonly key: string;
}

/** The relay's limit. */
const MAX_BYTES = 200 * 1024 * 1024;

/**
 * A type that a browser may show from this site's own address. The sender says what the type is, and
 * a page or a drawing that carries script must never run as ours.
 */
const SHOWN =
  /^(image\/(png|jpe?g|gif|webp|avif)|video\/(mp4|webm|ogg|quicktime)|audio\/[\w.+-]+)$/;

export const safeMime = (mime: string): string =>
  SHOWN.test(mime) ? mime : 'application/octet-stream';

export const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Null for anything that is not such a description: it comes from another person's browser. */
export function parseSealed(value: unknown): SealedRef | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, name, mime, size, chunk, key } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !/^[0-9A-Za-z_-]{1,64}$/.test(id)) return null;
  if (typeof name !== 'string' || name === '' || name.length > 300) return null;
  if (typeof mime !== 'string' || mime.length > 200) return null;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > MAX_BYTES) {
    return null;
  }
  // One size for all, so that nobody is made to open a file a byte at a time.
  if (chunk !== CHUNK_BYTES) return null;
  // 32 bytes.
  if (typeof key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(key)) return null;
  return { id, name, mime: safeMime(mime), size, chunk, key };
}
