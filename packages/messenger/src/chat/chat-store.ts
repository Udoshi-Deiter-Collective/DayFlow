import { MessengerError } from '../errors.js';
import { promised } from '../local/databases.js';

/**
 * What this device keeps of its chats beside the encryption store: messages that wait, drafts, names
 * and the last list. Each record is encrypted, and its name is a keyed hash, so that the raw database
 * shows how many records there are and nothing else.
 */

export type RecordKind =
  | 'outbox'
  | 'draft'
  | 'name'
  | 'group_name'
  | 'hidden'
  | 'list'
  /** When the identity of a person changed. */
  | 'person';

export interface ChatStore {
  /** By ID, in no order. */
  all(kind: RecordKind): ReadonlyMap<string, unknown>;
  get(kind: RecordKind, id: string): unknown;
  /** Resolves once it is on the disk. */
  put(kind: RecordKind, id: string, value: unknown): Promise<void>;
  remove(kind: RecordKind, id: string): Promise<void>;
  /** Writes these unless something is there under the same name. */
  adopt(records: readonly ChatRecord[]): Promise<void>;
  records(): readonly ChatRecord[];
  clear(): Promise<void>;
  close(): void;
}

export interface ChatRecord {
  readonly kind: RecordKind;
  readonly id: string;
  readonly value: unknown;
}

const RECORDS = 'records';

interface Locked {
  readonly iv: Uint8Array<ArrayBuffer>;
  readonly data: ArrayBuffer;
}

interface Keys {
  readonly names: CryptoKey;
  readonly values: CryptoKey;
}

const encode = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

/** From the key of the encryption store, for these two purposes only. */
async function deriveKeys(storeKey: Uint8Array<ArrayBuffer>): Promise<Keys> {
  const base = await crypto.subtle.importKey('raw', storeKey, 'HKDF', false, ['deriveKey']);
  const from = (purpose: string) => ({
    ...{ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32) },
    info: encode(`dayflow-messenger-chat ${purpose}`),
  });
  const [names, values] = await Promise.all([
    crypto.subtle.deriveKey(
      from('names'),
      base,
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign'],
    ),
    crypto.subtle.deriveKey(from('values'), base, { name: 'AES-GCM', length: 256 }, false, [
      ...(['encrypt', 'decrypt'] as const),
    ]),
  ]);
  return { names, values };
}

const pathOf = (kind: RecordKind, id: string): string => `${kind} ${id}`;

async function nameOf({ names }: Keys, path: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', names, encode(path)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The name goes into the seal, so that no record can take the place of another. */
async function lock({ values }: Keys, name: string, record: ChatRecord): Promise<Locked> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const algorithm = { name: 'AES-GCM', iv, additionalData: encode(name) };
  const data = await crypto.subtle.encrypt(algorithm, values, encode(JSON.stringify(record)));
  return { iv, data };
}

async function unlock({ values }: Keys, name: string, locked: Locked): Promise<ChatRecord | null> {
  try {
    const algorithm = { name: 'AES-GCM', iv: locked.iv, additionalData: encode(name) };
    const text = await crypto.subtle.decrypt(algorithm, values, locked.data);
    return JSON.parse(new TextDecoder().decode(text)) as ChatRecord;
  } catch {
    // Damaged. Nobody can read it any more, and the others must stay usable.
    return null;
  }
}

export async function openChatStore(
  database: string,
  storeKey: Uint8Array<ArrayBuffer>,
): Promise<ChatStore> {
  const opening = indexedDB.open(database, 1);
  opening.onupgradeneeded = () => void opening.result.createObjectStore(RECORDS);
  const [db, keys] = await Promise.all([promised(opening), deriveKeys(storeKey)]);
  // A deletion must not wait for this connection.
  db.onversionchange = () => db.close();

  const write = async (use: (records: IDBObjectStore) => void): Promise<void> => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(RECORDS, 'readwrite', { durability: 'strict' });
    } catch {
      throw new MessengerError('local_storage_failed');
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(new MessengerError('local_storage_failed'));
      use(tx.objectStore(RECORDS));
    });
  };

  const reading = db.transaction(RECORDS).objectStore(RECORDS);
  const [names, lockedAll] = await Promise.all([
    promised(reading.getAllKeys()) as Promise<string[]>,
    promised(reading.getAll()) as Promise<Locked[]>,
  ]);
  const read = await Promise.all(
    names.map((name, index) => unlock(keys, name, lockedAll[index] as Locked)),
  );
  let known: ReadonlyMap<string, ChatRecord> = new Map(
    read.flatMap((r) => (r === null ? [] : [[pathOf(r.kind, r.id), r] as const])),
  );

  /** One write after the other, so that the last one wins on the disk too. */
  let queue: Promise<void> = Promise.resolve();
  const inTurn = (use: () => Promise<void>): Promise<void> => {
    const result = queue.then(use);
    queue = result.catch(() => undefined);
    return result;
  };
  const save = (records: readonly ChatRecord[]): Promise<void> =>
    inTurn(async () => {
      const locked = await Promise.all(
        records.map(async (record) => {
          const name = await nameOf(keys, pathOf(record.kind, record.id));
          return [name, await lock(keys, name, record)] as const;
        }),
      );
      await write((store) => {
        for (const [name, value] of locked) store.put(value, name);
      });
      known = new Map([...known, ...records.map((r) => [pathOf(r.kind, r.id), r] as const)]);
    });

  return {
    all: (kind) =>
      new Map([...known.values()].filter((r) => r.kind === kind).map((r) => [r.id, r.value])),
    get: (kind, id) => known.get(pathOf(kind, id))?.value,
    put: (kind, id, value) => save([{ kind, id, value }]),
    remove: (kind, id) =>
      inTurn(async () => {
        const path = pathOf(kind, id);
        if (!known.has(path)) return;
        const name = await nameOf(keys, path);
        await write((store) => void store.delete(name));
        known = new Map([...known].filter(([other]) => other !== path));
      }),
    adopt: (records) => save(records.filter((r) => !known.has(pathOf(r.kind, r.id)))),
    records: () => [...known.values()],
    clear: () =>
      inTurn(async () => {
        await write((store) => void store.clear());
        known = new Map();
      }),
    close: () => db.close(),
  };
}
