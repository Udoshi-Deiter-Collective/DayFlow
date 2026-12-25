import { MessengerError } from '../errors.js';

export const RECORDS_DATABASE = 'dayflow-messenger';
const BLOCKED_AFTER_MS = 5000;

/** The names come from the SDK (45.4.0), which gets the prefix. */
export const cryptoDatabases = (prefix: string): readonly string[] => [
  `${prefix}::matrix-sdk-crypto`,
  `${prefix}::matrix-sdk-crypto-meta`,
];

/** What the package itself keeps of the chats. Without it, the device is still usable. */
export const chatDatabase = (prefix: string): string => `${prefix}-chat`;

export const promised = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new MessengerError('local_storage_failed'));
  });

export async function existingDatabases(): Promise<ReadonlySet<string>> {
  const all = await indexedDB.databases();
  return new Set(all.flatMap(({ name }) => (name === undefined ? [] : [name])));
}

/**
 * Deletes databases and looks again. The SDK's own `clearStores` reports success also when a
 * deletion failed or waits for another tab.
 */
export async function deleteDatabases(names: readonly string[]): Promise<void> {
  await Promise.all(
    names.map(
      (name) =>
        new Promise<void>((resolve, reject) => {
          const left = (): void => reject(new MessengerError('local_data_left'));
          const request = indexedDB.deleteDatabase(name);
          let timer: ReturnType<typeof setTimeout> | undefined;
          request.onblocked = () => {
            timer = setTimeout(left, BLOCKED_AFTER_MS);
          };
          request.onsuccess = () => {
            clearTimeout(timer);
            resolve();
          };
          request.onerror = left;
        }),
    ),
  );
  const existing = await existingDatabases();
  if (names.some((name) => existing.has(name))) throw new MessengerError('local_data_left');
}
