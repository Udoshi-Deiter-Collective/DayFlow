/**
 * The key of one encryption store, locked by a browser key that cannot be exported (D-08). That
 * stops a copy of the stored data from being enough. It does not stop code running in this page.
 */

type Bytes = Uint8Array<ArrayBuffer>;

export interface WrappedKey {
  readonly key: CryptoKey;
  readonly iv: Bytes;
  readonly data: ArrayBuffer;
}

const STORE_KEY_BYTES = 32;

export async function newStoreKey(): Promise<{
  readonly bytes: Bytes;
  readonly wrapped: WrappedKey;
}> {
  const bytes = crypto.getRandomValues(new Uint8Array(STORE_KEY_BYTES));
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  return { bytes, wrapped: { key, iv, data } };
}

export async function openStoreKey({ key, iv, data }: WrappedKey): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data));
}
