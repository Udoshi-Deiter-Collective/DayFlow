/** Where the Matrix keys of this browser are kept, for those who only need to remove them. */

export const CRYPTO_PREFIX = 'dayflow-chat-';

/** On signing out: the keys go with the session. */
export async function forgetMatrixKeys(): Promise<void> {
  const all = (await globalThis.indexedDB?.databases?.()) ?? [];
  for (const { name } of all) {
    if (name?.startsWith(CRYPTO_PREFIX)) indexedDB.deleteDatabase(name);
  }
}
