/**
 * Files sealed before they leave the browser, in chunks, so that any part of a long video can be
 * opened without the rest. AES-256-GCM. Each file has its own key, which travels inside the
 * encrypted message, so a chunk's number is a safe nonce. The number and the file's length are
 * authenticated: chunks cannot be moved, left out or cut off.
 */

/** Plain bytes to a chunk. */
export const CHUNK_BYTES = 1024 * 1024;
const TAG_BYTES = 16;

export interface SealedFile {
  /** Plain length in bytes, as the message states it. */
  readonly size: number;
  readonly chunk: number;
}

export const newFileKey = (): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(32));

/** An empty file still has one chunk, which proves that it is empty. */
const chunkCount = (size: number, chunk: number): number => Math.max(1, Math.ceil(size / chunk));

export const cipherSize = (size: number, chunk = CHUNK_BYTES): number =>
  size + chunkCount(size, chunk) * TAG_BYTES;

const importKey = (raw: Uint8Array<ArrayBuffer>, use: 'encrypt' | 'decrypt'): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);

function params(index: number, { size, chunk }: SealedFile): AesGcmParams {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, index);
  const additionalData = new Uint8Array(12);
  const view = new DataView(additionalData.buffer);
  view.setBigUint64(0, BigInt(size));
  view.setUint32(8, chunk);
  return { name: 'AES-GCM', iv, additionalData };
}

/** The sealed file, made chunk by chunk so that a large one is not read into memory at once. */
export async function encryptFile(
  file: Blob,
  rawKey: Uint8Array<ArrayBuffer>,
  chunk = CHUNK_BYTES,
): Promise<Blob> {
  const key = await importKey(rawKey, 'encrypt');
  const shape = { size: file.size, chunk };
  // Each part as a Blob of its own, which a browser may keep on disk.
  const sealed: Blob[] = [];
  for (let i = 0; i < chunkCount(file.size, chunk); i++) {
    const plain = await file.slice(i * chunk, (i + 1) * chunk).arrayBuffer();
    sealed.push(new Blob([await crypto.subtle.encrypt(params(i, shape), key, plain)]));
  }
  return new Blob(sealed);
}

/**
 * The plain bytes `start` to `end`, both included, as in a Range header. `read` gives the sealed
 * bytes of a range; it is asked once, for whole chunks.
 */
export async function decryptRange(
  read: (start: number, end: number) => Promise<Uint8Array<ArrayBuffer>>,
  rawKey: Uint8Array<ArrayBuffer>,
  shape: SealedFile,
  start: number,
  end: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const { size, chunk } = shape;
  const isWholeEmpty = size === 0 && start === 0 && end === -1;
  if (!isWholeEmpty && (start < 0 || end < start || end >= size)) {
    throw new RangeError('That part is not in the file');
  }
  const key = await importKey(rawKey, 'decrypt');
  const first = Math.floor(start / chunk);
  const last = isWholeEmpty ? 0 : Math.floor(end / chunk);
  const span = chunk + TAG_BYTES;
  const sealed = await read(first * span, Math.min((last + 1) * span, cipherSize(size, chunk)) - 1);
  const out = new Uint8Array(end - start + 1);
  for (let i = first; i <= last; i++) {
    const at = (i - first) * span;
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(params(i, shape), key, sealed.subarray(at, at + span)),
    );
    const from = Math.max(start - i * chunk, 0);
    const to = Math.min(end - i * chunk + 1, plain.length);
    out.set(plain.subarray(from, to), Math.max(i * chunk - start, 0));
  }
  return out;
}
