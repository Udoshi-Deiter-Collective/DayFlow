const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const databaseNames = async (): Promise<readonly string[]> =>
  (await indexedDB.databases()).flatMap(({ name }) => name ?? []);

const bytesAsText = (bytes: Iterable<number>): string =>
  Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');

function asText(value: unknown): string {
  if (value instanceof ArrayBuffer) return bytesAsText(new Uint8Array(value));
  if (ArrayBuffer.isView(value)) {
    return bytesAsText(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  }
  if (Array.isArray(value)) {
    const isBytes = value.every((item) => typeof item === 'number' && item >= 0 && item < 256);
    return isBytes ? bytesAsText(value) : value.map(asText).join('\n');
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value)
      .map(([name, inner]) => `${name}=${asText(inner)}`)
      .join('\n');
  }
  return String(value);
}

export async function storedText(): Promise<string> {
  const found = [asText({ ...localStorage }), asText({ ...sessionStorage })];
  for (const name of await databaseNames()) {
    const db = await settled(indexedDB.open(name));
    for (const store of db.objectStoreNames) {
      const all = db.transaction(store).objectStore(store);
      const [values, keys] = await Promise.all([settled(all.getAll()), settled(all.getAllKeys())]);
      found.push(name, asText(values), asText(keys));
    }
    db.close();
  }
  return found.join('\n');
}

export const storedNames = async (): Promise<readonly string[]> =>
  [
    ...(await databaseNames()),
    ...Object.keys({ ...localStorage }),
    ...Object.keys({ ...sessionStorage }),
  ].sort();

export const deleteDatabase = async (name: string): Promise<void> => {
  await settled(indexedDB.deleteDatabase(name));
};

export async function deleteEncryptionStores(): Promise<void> {
  const names = (await databaseNames()).filter((name) => name.includes('matrix-sdk'));
  await Promise.all(names.map(deleteDatabase));
}
