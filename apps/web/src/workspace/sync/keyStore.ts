/**
 * Keeps each account's vault secret on this device, locked by a browser key that cannot be exported.
 * That stops a copy of the stored data from being enough; it does not stop code running in this page.
 */

import type { Bytes, OpenVault } from '@dayflow/sync';

export interface KeyStore {
  load(scope: string): Promise<OpenVault | null>;
  save(scope: string, vault: OpenVault): Promise<void>;
  remove(scope: string): Promise<void>;
}

interface Stored {
  readonly vaultId: string;
  readonly key: CryptoKey;
  readonly iv: Bytes;
  readonly data: ArrayBuffer;
}

const DATABASE = 'dayflow-sync';
const STORE = 'keys';

const promised = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('storage failed'));
  });

const withStore = async <T>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> => {
  const opening = indexedDB.open(DATABASE, 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore(STORE);
  };
  const db = await promised(opening);
  try {
    const tx = db.transaction(STORE, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('storage failed'));
    });
    const [result] = await Promise.all([promised(use(tx.objectStore(STORE))), done]);
    return result;
  } finally {
    db.close();
  }
};

export const browserKeyStore: KeyStore = {
  load: async (scope) => {
    const stored = await withStore<Stored | undefined>('readonly', (s) => s.get(scope));
    if (stored === undefined) return null;
    const { vaultId, key, iv, data } = stored;
    const secret = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return { id: vaultId, secret: new Uint8Array(secret) };
  },
  save: async (scope, { id, secret }) => {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, secret);
    const stored: Stored = { vaultId: id, key, iv, data };
    await withStore('readwrite', (s) => s.put(stored, scope));
  },
  remove: async (scope) => {
    await withStore('readwrite', (s) => s.delete(scope));
  },
};
