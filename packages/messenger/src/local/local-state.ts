import { MessengerError } from '../errors.js';
import {
  chatDatabase,
  cryptoDatabases,
  deleteDatabases,
  existingDatabases,
  promised,
  RECORDS_DATABASE,
} from './databases.js';
import {
  type ResultRecord,
  readResultRecord,
  readSignOutMark,
  readStoreEntry,
  type SignOutMark,
  type StoredDevice,
  type StoreEntry,
} from './records.js';
import { newStoreKey, openStoreKey } from './store-key.js';

/**
 * What this browser knows about the messenger, without the SDK. Every record belongs to one account
 * (`scope`). A record that cannot be read makes a call reject: unknown is never "absent".
 */
export interface LocalState {
  /** The device in use. Null while its sign-in has ended (`markEnded`). */
  current(scope: string): Promise<StoredDevice | null>;
  /** Stores kept after a mismatch, oldest first (D-06). */
  kept(scope: string): Promise<readonly StoredDevice[]>;
  record(scope: string): Promise<ResultRecord | null>;
  setRecord(scope: string, record: ResultRecord | null): Promise<void>;
  /** "Messages were on here". Names nobody. */
  hasNote(): Promise<boolean>;
  setNote(on: boolean): Promise<void>;
  signOutMark(): Promise<SignOutMark | null>;
  setSignOutMark(mark: Pick<SignOutMark, 'scope' | 'isCertain'> | null): Promise<void>;
  /**
   * A restore has begun here and has not ended. The device counts as ready long before its earlier
   * messages are back, so only this tells that they are still missing.
   */
  isRestoring(scope: string): Promise<boolean>;
  setRestoring(scope: string, on: boolean): Promise<void>;
  /**
   * After a restore that brought back everything it could: how many entries of this backup version
   * nobody can open, with the right key either. Null: no such restore here.
   */
  unopenable(scope: string): Promise<Unopenable | null>;
  setUnopenable(scope: string, found: Unopenable): Promise<void>;
  /** The IDs and the encryption databases of the device in use both exist, also after an end. */
  holdsStore(scope: string): Promise<boolean>;
  /** After `signed_out`: stops use of the stores of this scope and notes the time. Deletes nothing. */
  markEnded(scope: string, at: number): Promise<void>;
  /** The time of the first unclear end, or null. */
  endedAt(): Promise<number | null>;
  /**
   * After any sign-in, before anything else of the messenger: deletes the stores of all other scopes
   * and the note (D-33). Rejects if something is left; then the messenger must not open.
   */
  settleAfterSignIn(scope: string): Promise<void>;
  /** Deletes stores whose sign-in ended at least 7 days ago. */
  expire(now: number): Promise<void>;
  /** Deletes everything of this scope and proves it. Rejects if a database is left. */
  wipe(scope: string): Promise<void>;
}

/** What only the tab that owns the client may do. */
export interface OwnerState extends LocalState {
  /** Remembers a new device with a key of its own. The one before it is kept. */
  addDevice(scope: string, userId: string, deviceId: string): Promise<StoredDevice>;
  storageKey(scope: string, deviceId: string): Promise<Uint8Array<ArrayBuffer>>;
  /** Deletes one store that was kept after a mismatch. Rejects for the one in use. */
  deleteKept(scope: string, deviceId: string): Promise<void>;
  /** Forgets a device whose databases are certainly gone. Rejects if one is left. */
  forgetLostDevice(scope: string, deviceId: string): Promise<void>;
}

export interface Unopenable {
  readonly version: string;
  readonly count: number;
}

export const KEPT_AFTER_END_MS = 7 * 24 * 60 * 60 * 1000;

const NOTE = 'dayflow-messenger-note';
const SIGN_OUT = 'dayflow-messenger-sign-out';
const RESTORING = 'dayflow-messenger-restoring';
const RESTORED = 'dayflow-messenger-restored';
const STORES = 'stores';
const RECORDS = 'records';

type StoreId = readonly [scope: string, deviceId: string];
const prefixOf = (deviceId: string): string => `dayflow-messenger-${deviceId}`;

async function transact<T>(
  mode: IDBTransactionMode,
  use: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  const opening = indexedDB.open(RECORDS_DATABASE, 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore(STORES);
    opening.result.createObjectStore(RECORDS);
  };
  const db = await promised(opening);
  try {
    const tx = db.transaction([STORES, RECORDS], mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(new MessengerError('local_storage_failed'));
    });
    const [result] = await Promise.all([
      use(tx).catch((error: unknown) => {
        // A half-made change must not be written.
        try {
          tx.abort();
        } catch {
          // Already over.
        }
        throw error;
      }),
      done,
    ]);
    return result;
  } finally {
    db.close();
  }
}

/** Reading must not create the database: people who never had messages have none (D-01). */
const readOr = async <T>(absent: T, use: (tx: IDBTransaction) => Promise<T>): Promise<T> =>
  (await existingDatabases()).has(RECORDS_DATABASE) ? transact('readonly', use) : absent;

async function storeIds(tx: IDBTransaction): Promise<readonly StoreId[]> {
  const keys = await promised(tx.objectStore(STORES).getAllKeys());
  return keys as unknown as StoreId[];
}

async function entriesOf(tx: IDBTransaction, scope: string): Promise<readonly StoreEntry[]> {
  const ids = (await storeIds(tx)).filter(([owner]) => owner === scope);
  const values = await Promise.all(ids.map((id) => promised(tx.objectStore(STORES).get([...id]))));
  return values.map(readStoreEntry).sort((a, b) => a.addedAt - b.addedAt);
}

const put = async (tx: IDBTransaction, entry: StoreEntry): Promise<void> => {
  await promised(tx.objectStore(STORES).put(entry, [entry.scope, entry.deviceId]));
};

const deviceOf = ({ userId, deviceId, prefix }: StoreEntry): StoredDevice => ({
  userId,
  deviceId,
  prefix,
});

/** The databases go first, so that a failure leaves the entry and the next try finds them again. */
async function deleteStore([scope, deviceId]: StoreId): Promise<void> {
  const prefix = prefixOf(deviceId);
  await deleteDatabases([chatDatabase(prefix), ...cryptoDatabases(prefix)]);
  await transact('readwrite', (tx) =>
    promised(tx.objectStore(STORES).delete([scope, deviceId])).then(() => undefined),
  );
}

/** Tries every store before it reports a failure. */
async function deleteStores(ids: readonly StoreId[]): Promise<void> {
  const results = await Promise.allSettled(ids.map(deleteStore));
  if (results.some((r) => r.status === 'rejected')) throw new MessengerError('local_data_left');
}

/** Deletes the result records that are over, then the database itself once it is empty. */
async function tidy(isOver: (scope: string) => boolean): Promise<void> {
  if (!(await existingDatabases()).has(RECORDS_DATABASE)) return;
  const isEmpty = await transact('readwrite', async (tx) => {
    const records = tx.objectStore(RECORDS);
    const scopes = (await promised(records.getAllKeys())) as string[];
    await Promise.all(scopes.filter(isOver).map((s) => promised(records.delete(s))));
    const left = await promised(records.count());
    return left === 0 && (await storeIds(tx)).length === 0;
  });
  if (isEmpty) await deleteDatabases([RECORDS_DATABASE]);
}

function readNote(): 'on' | number | null {
  const note = localStorage.getItem(NOTE);
  if (note === null || note === 'on') return note;
  const at = /^ended:(\d+)$/.exec(note)?.[1];
  if (at === undefined) throw new MessengerError('local_record_unreadable');
  return Number(at);
}

const writeEnd = (at: number): void => localStorage.setItem(NOTE, `ended:${Math.trunc(at)}`);

/** Null also for what cannot be read: then nothing is known to be restored. */
function readRestored(): (Unopenable & { readonly scope: string }) | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(RESTORED) ?? 'null');
    const { scope, version, count } = (value ?? {}) as Readonly<Record<string, unknown>>;
    const isWhole =
      typeof scope === 'string' && typeof version === 'string' && Number.isInteger(count);
    return isWhole ? { scope, version, count: count as number } : null;
  } catch {
    return null;
  }
}

const forgetRestoring = (isOver: (scope: string) => boolean): void => {
  const scope = localStorage.getItem(RESTORING);
  if (scope !== null && isOver(scope)) localStorage.removeItem(RESTORING);
  if (localStorage.getItem(RESTORED) === null) return;
  const restored = readRestored();
  if (restored === null || isOver(restored.scope)) localStorage.removeItem(RESTORED);
};

/**
 * What the app itself keeps about an account's messages: the board's history of who waited, and the
 * settings of its alerts. They go with the messages.
 */
const forgetAppState = (isOver: (scope: string) => boolean): void => {
  const waiting = 'dayflow-messenger-waiting:';
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(waiting) && isOver(key.slice(waiting.length))) localStorage.removeItem(key);
  }
};

export function openOwnerState(now: () => number): OwnerState {
  const allStores = (): Promise<readonly StoreId[]> => readOr<readonly StoreId[]>([], storeIds);
  const entries = (scope: string): Promise<readonly StoreEntry[]> =>
    readOr<readonly StoreEntry[]>([], (tx) => entriesOf(tx, scope));

  return {
    current: async (scope) => {
      const entry = (await entries(scope)).find((e) => e.current && e.endedAt === null);
      return entry === undefined ? null : deviceOf(entry);
    },
    kept: async (scope) => (await entries(scope)).filter((e) => !e.current).map(deviceOf),
    record: (scope) =>
      readOr<ResultRecord | null>(null, async (tx) => {
        const value: unknown = await promised(tx.objectStore(RECORDS).get(scope));
        return value === undefined ? null : readResultRecord(value);
      }),
    setRecord: async (scope, record) => {
      if (record === null) {
        await tidy((s) => s === scope);
        return;
      }
      const checked = readResultRecord(record);
      await transact('readwrite', (tx) => promised(tx.objectStore(RECORDS).put(checked, scope)));
    },

    hasNote: async () => localStorage.getItem(NOTE) !== null,
    setNote: async (on) => (on ? localStorage.setItem(NOTE, 'on') : localStorage.removeItem(NOTE)),
    signOutMark: async () => {
      const text = localStorage.getItem(SIGN_OUT);
      if (text === null) return null;
      try {
        return readSignOutMark(JSON.parse(text));
      } catch {
        throw new MessengerError('local_record_unreadable');
      }
    },
    setSignOutMark: async (mark) =>
      mark === null
        ? localStorage.removeItem(SIGN_OUT)
        : localStorage.setItem(SIGN_OUT, JSON.stringify({ ...mark, at: now() })),

    isRestoring: async (scope) => localStorage.getItem(RESTORING) === scope,
    setRestoring: async (scope, on) => {
      if (on) localStorage.setItem(RESTORING, scope);
      else if (localStorage.getItem(RESTORING) === scope) localStorage.removeItem(RESTORING);
    },
    unopenable: async (scope) => {
      const restored = readRestored();
      return restored?.scope === scope
        ? { version: restored.version, count: restored.count }
        : null;
    },
    setUnopenable: async (scope, { version, count }) =>
      localStorage.setItem(RESTORED, JSON.stringify({ scope, version, count })),

    holdsStore: async (scope) => {
      const entry = (await entries(scope)).find((e) => e.current);
      if (entry === undefined) return false;
      const existing = await existingDatabases();
      return cryptoDatabases(entry.prefix).every((name) => existing.has(name));
    },
    markEnded: async (scope, at) => {
      if ((await allStores()).some(([owner]) => owner === scope)) {
        await transact('readwrite', async (tx) => {
          const open = (await entriesOf(tx, scope)).filter((e) => e.endedAt === null);
          await Promise.all(open.map((e) => put(tx, { ...e, endedAt: at })));
        });
      }
      if (typeof readNote() !== 'number') writeEnd(at);
    },
    endedAt: async () => {
      const note = readNote();
      return typeof note === 'number' ? note : null;
    },
    settleAfterSignIn: async (scope) => {
      const all = await allStores();
      await deleteStores(all.filter(([owner]) => owner !== scope));
      await tidy((s) => s !== scope);
      forgetRestoring((s) => s !== scope);
      forgetAppState((s) => s !== scope);
      if (all.some(([owner]) => owner === scope)) {
        await transact('readwrite', async (tx) => {
          const ended = (await entriesOf(tx, scope)).filter((e) => e.endedAt !== null);
          await Promise.all(ended.map((e) => put(tx, { ...e, endedAt: null })));
        });
        // Never without the note while messages are here: a sign-out would delete them unasked.
        localStorage.setItem(NOTE, 'on');
      } else localStorage.removeItem(NOTE);
    },
    expire: async (time) => {
      const note = readNote();
      // An end that lies in the future came from a wrong clock. It counts from now.
      if (typeof note === 'number' && note > time) writeEnd(time);
      const ids = await allStores();
      if (ids.length === 0) return;
      const over = await transact('readwrite', async (tx) => {
        const scopes = [...new Set(ids.map(([scope]) => scope))];
        const all = (await Promise.all(scopes.map((s) => entriesOf(tx, s)))).flat();
        const ahead = all.filter((e) => e.endedAt !== null && e.endedAt > time);
        await Promise.all(ahead.map((e) => put(tx, { ...e, endedAt: time })));
        return all.filter((e) => e.endedAt !== null && time - e.endedAt >= KEPT_AFTER_END_MS);
      });
      if (over.length === 0) return;
      await deleteStores(over.map((e) => [e.scope, e.deviceId]));
      const left = new Set((await allStores()).map(([scope]) => scope));
      await tidy((s) => over.some((e) => e.scope === s) && !left.has(s));
      forgetRestoring((s) => !left.has(s));
    },
    wipe: async (scope) => {
      await deleteStores((await allStores()).filter(([owner]) => owner === scope));
      await tidy((s) => s === scope);
      forgetRestoring((s) => s === scope);
      forgetAppState((s) => s === scope);
      localStorage.removeItem('dayflow-messenger-pushkey');
      localStorage.removeItem('dayflow-messenger-quiet');
      localStorage.removeItem(NOTE);
    },

    addDevice: async (scope, userId, deviceId) => {
      const { wrapped } = await newStoreKey();
      const prefix = prefixOf(deviceId);
      const entry: StoreEntry = {
        scope,
        userId,
        deviceId,
        prefix,
        addedAt: now(),
        current: true,
        endedAt: null,
        wrapped,
      };
      await transact('readwrite', async (tx) => {
        const before = (await entriesOf(tx, scope)).filter((e) => e.current);
        await Promise.all(before.map((e) => put(tx, { ...e, current: false })));
        // `add`, not `put`: replacing the key of an existing store would lose that store.
        await promised(tx.objectStore(STORES).add(entry, [scope, deviceId]));
      });
      return deviceOf(entry);
    },
    storageKey: async (scope, deviceId) => {
      const entry = (await entries(scope)).find((e) => e.deviceId === deviceId);
      if (entry === undefined) throw new MessengerError('local_record_unreadable');
      return openStoreKey(entry.wrapped);
    },
    deleteKept: async (scope, deviceId) => {
      const entry = (await entries(scope)).find((e) => e.deviceId === deviceId);
      if (entry === undefined || entry.current) throw new MessengerError('local_record_unreadable');
      await deleteStore([scope, deviceId]);
    },
    forgetLostDevice: async (scope, deviceId) => {
      const existing = await existingDatabases();
      if (cryptoDatabases(prefixOf(deviceId)).some((name) => existing.has(name))) {
        throw new MessengerError('local_data_left');
      }
      await deleteStore([scope, deviceId]);
    },
  };
}

export const openLocalState = (now: () => number = Date.now): LocalState => openOwnerState(now);
