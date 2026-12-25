import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../fakes.test-support.js';
import { cryptoDatabases, promised } from './databases.js';
import { KEPT_AFTER_END_MS, openOwnerState } from './local-state.js';
import { newStoreKey, openStoreKey } from './store-key.js';

const MARKS = { storageKeyId: 'k', identityKey: null, backupVersion: '1' };
const RECORD = { path: 'new_key', reason: 'lost', startedAt: 5, before: MARKS } as const;

let time = 1000;
const local = openOwnerState(() => time);

const openDatabase = (name: string): Promise<IDBDatabase> => {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => request.result.createObjectStore('x');
  return promised(request);
};
/** As the SDK would do when it opens the store. */
const createStore = async (prefix: string): Promise<void> => {
  for (const name of cryptoDatabases(prefix)) (await openDatabase(name)).close();
};
const addWithStore = async (scope: string, deviceId: string): Promise<void> => {
  time += 1;
  await createStore((await local.addDevice(scope, `@${scope}:x`, deviceId)).prefix);
};
const databases = async (): Promise<readonly (string | undefined)[]> =>
  (await indexedDB.databases()).map((d) => d.name).sort();
const ids = async (scope: string): Promise<readonly string[]> =>
  (await local.kept(scope)).map((d) => d.deviceId);

/** Every value in our own database, as one text. */
const dump = async (): Promise<readonly unknown[]> => {
  const db = await promised(indexedDB.open('dayflow-messenger', 1));
  const tx = db.transaction(['stores', 'records']);
  const all = await Promise.all(
    ['stores', 'records'].map((s) => promised(tx.objectStore(s).getAll())),
  );
  db.close();
  return all.flat();
};

beforeEach(() => {
  time = 1000;
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', fakeStorage());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the store key', () => {
  it('comes back unchanged and lies nowhere in the clear', async () => {
    const { bytes, wrapped } = await newStoreKey();
    expect(bytes).toHaveLength(32);
    expect(await openStoreKey(wrapped)).toEqual(bytes);
    expect(wrapped.key.extractable).toBe(false);
    expect(Buffer.from(wrapped.data).includes(Buffer.from(bytes))).toBe(false);
    await expect(crypto.subtle.exportKey('raw', wrapped.key)).rejects.toThrow();
  });

  it('of a kept store stays readable after a new device was added', async () => {
    await addWithStore('ann', 'd1');
    const first = await local.storageKey('ann', 'd1');
    await addWithStore('ann', 'd2');
    expect(await local.storageKey('ann', 'd1')).toEqual(first);
    expect(await local.storageKey('ann', 'd2')).not.toEqual(first);
    expect(await ids('ann')).toEqual(['d1']);
    expect((await local.current('ann'))?.deviceId).toBe('d2');
  });

  it('is never replaced by adding the same device again', async () => {
    await addWithStore('ann', 'd1');
    const key = await local.storageKey('ann', 'd1');
    await expect(local.addDevice('ann', '@ann:x', 'd1')).rejects.toThrow();
    expect(await local.storageKey('ann', 'd1')).toEqual(key);
    expect((await local.current('ann'))?.deviceId).toBe('d1');
  });
});

describe('records', () => {
  it('creates no database by reading', async () => {
    expect(await local.current('ann')).toBeNull();
    expect(await local.record('ann')).toBeNull();
    await local.expire(time);
    await local.settleAfterSignIn('ann');
    await local.markEnded('ann', time);
    await local.wipe('ann');
    expect(await databases()).toEqual([]);
  });

  it('belong to one account', async () => {
    await addWithStore('ann', 'd1');
    await local.setRecord('ann', RECORD);
    expect(await local.current('ben')).toBeNull();
    expect(await local.record('ben')).toBeNull();
    expect(await local.holdsStore('ben')).toBe(false);
    await local.wipe('ben');
    expect(await local.record('ann')).toEqual(RECORD);
    expect(await local.holdsStore('ann')).toBe(true);
  });

  it('cannot hold a recovery key', async () => {
    const bad = [
      { ...RECORD, recoveryKey: 'EsTc' },
      { ...RECORD, before: { ...MARKS, key: 'EsTc' } },
      { ...RECORD, path: 'EsTc' },
    ];
    for (const record of bad) {
      await expect(local.setRecord('ann', record as never)).rejects.toThrow('unreadable');
    }
    expect(await databases()).toEqual([]);
  });

  it('that cannot be read are unknown, not absent, and can still be deleted', async () => {
    await addWithStore('ann', 'd1');
    await local.setRecord('ann', RECORD);
    const db = await promised(indexedDB.open('dayflow-messenger', 1));
    const tx = db.transaction(['stores', 'records'], 'readwrite');
    await promised(tx.objectStore('stores').put({ deviceId: 'd1' }, ['ann', 'd1']));
    await promised(tx.objectStore('records').put({ path: 'x' }, 'ann'));
    db.close();
    await expect(local.current('ann')).rejects.toThrow('unreadable');
    await expect(local.record('ann')).rejects.toThrow('unreadable');
    await expect(local.markEnded('ann', 1)).rejects.toThrow('unreadable');
    localStorage.setItem('dayflow-messenger-sign-out', '{}');
    await expect(local.signOutMark()).rejects.toThrow('unreadable');
    await local.wipe('ann');
    expect(await databases()).toEqual([]);
  });

  it('keeps the sign-out mark and the note', async () => {
    expect(await local.signOutMark()).toBeNull();
    await local.setSignOutMark({ scope: 'ann', isCertain: true });
    expect(await local.signOutMark()).toEqual({ scope: 'ann', isCertain: true, at: time });
    await local.setSignOutMark(null);
    expect(await local.signOutMark()).toBeNull();
    await local.setNote(true);
    expect(await local.hasNote()).toBe(true);
    await local.setNote(false);
    expect(await local.hasNote()).toBe(false);
  });
});

describe('wipe', () => {
  it('leaves nothing of the account', async () => {
    await addWithStore('ann', 'd1');
    await addWithStore('ann', 'd2');
    await local.setRecord('ann', RECORD);
    await local.setNote(true);
    await local.wipe('ann');
    expect(await databases()).toEqual([]);
    expect(await local.hasNote()).toBe(false);
    expect(await local.endedAt()).toBeNull();
  });

  it('rejects while a database is open elsewhere, and works on the second try', async () => {
    await addWithStore('ann', 'd1');
    const other = await openDatabase(`${(await local.current('ann'))?.prefix}::matrix-sdk-crypto`);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const wiping = expect(local.wipe('ann')).rejects.toThrow('local_data_left');
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1), { interval: 1 });
    await vi.advanceTimersByTimeAsync(5000);
    await wiping;
    vi.useRealTimers();
    expect((await local.current('ann'))?.deviceId).toBe('d1');
    other.close();
    await local.wipe('ann');
    expect(await databases()).toEqual([]);
  });
});

describe('after an unclear end', () => {
  it('keeps every store, out of use, with the time of the first end', async () => {
    await addWithStore('ann', 'd1');
    await addWithStore('ann', 'd2');
    await local.setNote(true);
    await local.markEnded('ann', 50);
    await local.markEnded('ann', 60);
    expect(await local.endedAt()).toBe(50);
    expect(await local.hasNote()).toBe(true);
    expect(await local.current('ann')).toBeNull();
    expect(await local.holdsStore('ann')).toBe(true);
    expect(await ids('ann')).toEqual(['d1']);
  });

  it('gives the stores back to the same account', async () => {
    await addWithStore('ann', 'd1');
    await local.setRecord('ann', RECORD);
    await local.markEnded('ann', 50);
    await local.settleAfterSignIn('ann');
    expect((await local.current('ann'))?.deviceId).toBe('d1');
    expect(await local.record('ann')).toEqual(RECORD);
    expect(await local.endedAt()).toBeNull();
    // Without the note, a sign-out would delete them without a question.
    expect(await local.hasNote()).toBe(true);
    await local.expire(50 + 2 * KEPT_AFTER_END_MS);
    expect(await local.holdsStore('ann')).toBe(true);
  });

  it('deletes them for another account, and tries again after a failure', async () => {
    await addWithStore('ann', 'd1');
    await local.setRecord('ann', RECORD);
    await local.markEnded('ann', 50);
    const other = await openDatabase('dayflow-messenger-d1::matrix-sdk-crypto-meta');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const settling = expect(local.settleAfterSignIn('ben')).rejects.toThrow('local_data_left');
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1), { interval: 1 });
    await vi.advanceTimersByTimeAsync(5000);
    await settling;
    vi.useRealTimers();
    expect(await local.hasNote()).toBe(true);
    other.close();
    await local.settleAfterSignIn('ben');
    expect(await databases()).toEqual([]);
    expect(await local.hasNote()).toBe(false);
  });

  it('deletes them after 7 days and not a millisecond before', async () => {
    await addWithStore('ann', 'd1');
    await local.setRecord('ann', RECORD);
    await local.markEnded('ann', 50);
    await local.expire(50 + KEPT_AFTER_END_MS - 1);
    expect(await local.holdsStore('ann')).toBe(true);
    await local.expire(50 + KEPT_AFTER_END_MS);
    expect(await databases()).toEqual([]);
    // The screen after an unclear end still says what happened.
    expect(await local.endedAt()).toBe(50);
  });

  it('counts an end in the future from now', async () => {
    await addWithStore('ann', 'd1');
    await local.markEnded('ann', 9_000_000);
    await local.expire(100);
    expect(await local.endedAt()).toBe(100);
    await local.expire(100 + KEPT_AFTER_END_MS);
    expect(await databases()).toEqual([]);
  });
});

describe('a store that the browser deleted', () => {
  it('is forgotten only if nothing of it is left', async () => {
    const { prefix } = await local.addDevice('ann', '@ann:x', 'd1');
    (await openDatabase(cryptoDatabases(prefix)[0] ?? '')).close();
    expect(await local.holdsStore('ann')).toBe(false);
    await expect(local.forgetLostDevice('ann', 'd1')).rejects.toThrow('local_data_left');
    expect(await dump()).toHaveLength(1);
    await promised(indexedDB.deleteDatabase(cryptoDatabases(prefix)[0] ?? ''));
    await local.forgetLostDevice('ann', 'd1');
    expect(await local.current('ann')).toBeNull();
  });
});

it('remembers an unfinished restore for its own account only, and until its stores are gone', async () => {
  const begin = async (): Promise<void> => {
    await addWithStore('ann', `d${time}`);
    await local.setRestoring('ann', true);
    expect([await local.isRestoring('ann'), await local.isRestoring('ben')]).toEqual([true, false]);
  };
  await begin();
  await local.setRestoring('ben', false);
  await local.settleAfterSignIn('ann');
  expect(await local.isRestoring('ann')).toBe(true);
  await local.setRestoring('ann', false);
  expect(await local.isRestoring('ann')).toBe(false);

  await begin();
  await local.settleAfterSignIn('ben');
  expect(localStorage).toHaveLength(0);
  await begin();
  await local.wipe('ann');
  expect(localStorage).toHaveLength(0);
  await begin();
  await local.markEnded('ann', time);
  await local.expire(time + KEPT_AFTER_END_MS);
  expect(await local.isRestoring('ann')).toBe(false);
});

it('remembers what a restore could not open for its own account only, and until its stores are gone', async () => {
  const found = { version: '3', count: 2 };
  const begin = async (): Promise<void> => {
    await addWithStore('ann', `d${time}`);
    await local.setUnopenable('ann', found);
    expect([await local.unopenable('ann'), await local.unopenable('ben')]).toEqual([found, null]);
  };
  await begin();
  // The end of a restore does not take it away.
  await local.setRestoring('ann', true);
  await local.setRestoring('ann', false);
  await local.settleAfterSignIn('ann');
  expect(await local.unopenable('ann')).toEqual(found);

  await local.settleAfterSignIn('ben');
  expect(localStorage).toHaveLength(0);
  await begin();
  await local.wipe('ann');
  expect(localStorage).toHaveLength(0);
  await begin();
  await local.markEnded('ann', time);
  await local.expire(time + KEPT_AFTER_END_MS);
  expect(await local.unopenable('ann')).toBeNull();
});

it.each([
  '{',
  '{"scope":"ann","version":3,"count":1}',
  '{"scope":"ann","version":"3","count":1.5}',
])(
  'takes a memory of a restore that it cannot read for none, and deletes it with the rest: %s',
  async (text) => {
    await addWithStore('ann', 'd1');
    localStorage.setItem('dayflow-messenger-restored', text);
    expect(await local.unopenable('ann')).toBeNull();
    await local.wipe('ann');
    expect(localStorage).toHaveLength(0);
  },
);
