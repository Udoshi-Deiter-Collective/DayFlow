import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FailedRefresh } from '../state/authStore';
import { settleLocalData } from './localData';

/** Against the package's real local records: a wrong deletion here loses messages for good. */

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 24, 10);
const NOTE = 'dayflow-messenger-note';
const ANN = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const BEN = '01BX5ZZKBKACTAV9WEVGEMMVRZ';

const opened = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** What the package leaves for an account with messages. */
async function seed(scope: string, deviceId = 'd1'): Promise<void> {
  const prefix = `dayflow-messenger-${deviceId}`;
  for (const end of ['', '-meta']) {
    (await opened(indexedDB.open(`${prefix}::matrix-sdk-crypto${end}`))).close();
  }
  const opening = indexedDB.open('dayflow-messenger', 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore('stores');
    opening.result.createObjectStore('records');
  };
  const db = await opened(opening);
  const entry = {
    scope,
    userId: '@u:example.test',
    deviceId,
    prefix,
    addedAt: NOW,
    current: true,
    endedAt: null,
    wrapped: { key: {}, iv: new Uint8Array(12), data: {} },
  };
  await opened(
    db.transaction('stores', 'readwrite').objectStore('stores').put(entry, [scope, deviceId]),
  );
  db.close();
  localStorage.setItem(NOTE, 'on');
}
const databases = async () => (await indexedDB.databases()).map(({ name }) => name).sort();
const ALL = [
  'dayflow-messenger',
  'dayflow-messenger-d1::matrix-sdk-crypto',
  'dayflow-messenger-d1::matrix-sdk-crypto-meta',
];
const ended = (code: string, firstCode = ''): FailedRefresh => ({
  kind: 'ended',
  code,
  firstCode,
  accountId: ANN,
});
const signedOut = (failedRefresh: FailedRefresh | null) =>
  settleLocalData({ accountId: null, failedRefresh });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.stubGlobal('indexedDB', new IDBFactory());
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([ended('DEVICE_REVOKED'), ended('SESSION_EXPIRED', 'DEVICE_REVOKED')])(
  'deletes everything after a certain end: %j',
  async (end) => {
    await seed(ANN);
    expect(await signedOut(end)).toEqual({ hasNote: true, localCopy: 'deleted', keptUntil: null });
    expect(await databases()).toEqual([]);
    // The next start of the app still says why.
    expect(await signedOut(null)).toMatchObject({ hasNote: true, localCopy: 'deleted' });
  },
);

it.each([
  'SESSION_REUSE_DETECTED',
  'SESSION_EXPIRED',
  'INVALID_REFRESH_TOKEN',
  'MISSING_REFRESH_TOKEN',
  'UNAUTHORIZED',
  'SOMETHING_NEW',
])('keeps the store for 7 days after %s', async (code) => {
  await seed(ANN);
  const kept = { hasNote: true, localCopy: 'kept', keptUntil: NOW + 7 * DAY };
  expect(await signedOut(ended(code))).toEqual(kept);
  vi.setSystemTime(NOW + 6 * DAY);
  // Asked again, and after a new start: the date does not move.
  expect(await signedOut(ended(code))).toEqual(kept);
  expect(await signedOut(null)).toEqual(kept);
  expect(await databases()).toEqual(ALL);

  vi.setSystemTime(NOW + 7 * DAY);
  expect(await signedOut(null)).toMatchObject({ hasNote: true, localCopy: 'deleted' });
  expect(await databases()).toEqual([]);
});

it.each([null, { kind: 'no_answer' } as const])(
  'neither deletes nor marks anything without an end: %j',
  async (failedRefresh) => {
    await seed(ANN);
    expect(await signedOut(failedRefresh)).toEqual({
      hasNote: true,
      localCopy: 'unknown',
      keptUntil: null,
    });
    expect(localStorage.getItem(NOTE)).toBe('on');
    vi.setSystemTime(NOW + 30 * DAY);
    await signedOut(null);
    expect(await databases()).toEqual(ALL);
  },
);

it('gives the store back to the same account, and deletes it for another', async () => {
  await seed(ANN);
  await signedOut(ended('SESSION_EXPIRED'));
  expect(await settleLocalData({ accountId: ANN, failedRefresh: null })).toEqual({
    hasNote: true,
    localCopy: 'none',
    keptUntil: null,
  });
  expect(await databases()).toEqual(ALL);
  expect(localStorage.getItem(NOTE)).toBe('on');

  await signedOut(ended('SESSION_EXPIRED'));
  expect(await settleLocalData({ accountId: BEN, failedRefresh: null })).toMatchObject({
    hasNote: false,
  });
  expect(await databases()).toEqual([]);
  expect(localStorage.getItem(NOTE)).toBeNull();
});

it('says nothing certain while a store cannot be deleted, and deletes it later', async () => {
  await seed(ANN);
  const deleting = vi.spyOn(indexedDB, 'deleteDatabase').mockImplementation(() => {
    const request = {} as IDBOpenDBRequest;
    queueMicrotask(() => request.onerror?.(new Event('error')));
    return request;
  });
  await expect(signedOut(ended('DEVICE_REVOKED'))).rejects.toThrow();
  await expect(signedOut(null)).rejects.toThrow();
  await expect(settleLocalData({ accountId: BEN, failedRefresh: null })).rejects.toThrow();
  deleting.mockRestore();
  expect(await signedOut(null)).toMatchObject({ hasNote: true, localCopy: 'deleted' });
});

const MARK = 'dayflow-messenger-sign-out';
const mark = (scope: string, isCertain: boolean) =>
  localStorage.setItem(MARK, JSON.stringify({ scope, isCertain, at: NOW }));

it.each<[string, boolean, Parameters<typeof settleLocalData>[0], boolean, boolean]>([
  // The name, whether the end was certain, the sign-in, whether messages and mark are left.
  ['any 401', false, { accountId: null, failedRefresh: ended('SESSION_EXPIRED') }, false, false],
  ['a certain end, and no answer', true, { accountId: null, failedRefresh: null }, false, false],
  ['no answer', false, { accountId: null, failedRefresh: { kind: 'no_answer' } }, true, true],
  ['nothing known yet', false, { accountId: null, failedRefresh: null }, true, true],
  ['a renewed sign-in', false, { accountId: ANN, failedRefresh: null, isFresh: true }, true, false],
  ['a sign-in from before', false, { accountId: ANN, failedRefresh: null }, true, true],
  ['another person', false, { accountId: BEN, failedRefresh: null, isFresh: true }, false, false],
])('ends an interrupted sign-out: %s', async (_name, isCertain, signIn, isKept, isMarked) => {
  await seed(ANN);
  mark(ANN, isCertain);
  const facts = await settleLocalData(signIn);
  expect(await databases()).toEqual(isKept ? ALL : []);
  expect(localStorage.getItem(MARK) !== null).toBe(isMarked);
  // Nobody is told about messages that a chosen sign-out has deleted.
  expect(facts.hasNote).toBe(isKept);
  expect(localStorage.getItem(NOTE)).toBe(isKept ? 'on' : null);
});

it('keeps the mark until everything is gone', async () => {
  await seed(ANN);
  mark(ANN, true);
  const deleting = vi.spyOn(indexedDB, 'deleteDatabase').mockImplementation(() => {
    const request = {} as IDBOpenDBRequest;
    queueMicrotask(() => request.onerror?.(new Event('error')));
    return request;
  });
  await expect(signedOut(null)).rejects.toThrow();
  await expect(settleLocalData({ accountId: BEN, failedRefresh: null })).rejects.toThrow();
  expect(localStorage.getItem(MARK)).not.toBeNull();
  deleting.mockRestore();
  await signedOut(null);
  expect(await databases()).toEqual([]);
  expect(localStorage.getItem(MARK)).toBeNull();
});

it('makes nothing in a browser that never had messages', async () => {
  for (const accountId of [ANN, null]) {
    expect(await settleLocalData({ accountId, failedRefresh: ended('SESSION_EXPIRED') })).toEqual({
      hasNote: false,
      localCopy: 'none',
      keptUntil: null,
    });
  }
  expect(await databases()).toEqual([]);
  expect(localStorage.getItem(NOTE)).toBeNull();
});
