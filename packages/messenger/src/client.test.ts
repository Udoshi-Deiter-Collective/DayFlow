import 'fake-indexeddb/auto';
import { serialize } from 'node:v8';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMessengerClient, type OpenedClient } from './client.js';
import type { RelaySession, SessionResult } from './contract.js';
import { type FakeRelay, fakeLocks, fakeRelay, fakeStorage } from './fakes.test-support.js';
import { promised } from './local/databases.js';
import { openOwnerState } from './local/local-state.js';
import { newStoreKey, type WrappedKey } from './local/store-key.js';
import { takeOwnership } from './session/owner-lock.js';
import { wipeLocalData } from './session/sign-out.js';

/** The real SDK with its real encryption store, against a homeserver that knows nothing. */

const HOME = 'https://matrix.test';
const D1 = '1'.repeat(32);
const D2 = '2'.repeat(32);
const ACCESS = 'syt_access_canary';
const REFRESH = 'syr_refresh_canary';

const session = (deviceId: string, over: Partial<RelaySession> = {}): SessionResult => ({
  kind: 'session',
  session: {
    homeserverUrl: HOME,
    userId: '@ann:test',
    deviceId,
    accessToken: ACCESS,
    refreshToken: REFRESH,
    expiresAt: new Date(Date.now() + 900_000).toISOString(),
    ...over,
  },
});

const matrixError = (status: number, errcode: string): Response =>
  Response.json({ errcode, error: errcode }, { status });

let isTokenKnown = true;
const requests: string[] = [];
const homeserver = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const { pathname } = new URL(String(input));
  requests.push(pathname);
  init?.signal?.throwIfAborted();
  const path = pathname.replace('/_matrix/client/', '');
  if (path === 'versions') return Response.json({ versions: ['v1.11'] });
  if (!isTokenKnown) return matrixError(401, 'M_UNKNOWN_TOKEN');
  if (path === 'v3/sync') {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 20);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new DOMException('', 'AbortError'));
      });
    });
    return Response.json({ next_batch: 's1' });
  }
  if (path === 'v3/keys/upload') {
    return Response.json({ one_time_key_counts: { signed_curve25519: 50 } });
  }
  if (path === 'v3/keys/query') return Response.json({ device_keys: {} });
  if (path.startsWith('v3/pushrules')) return Response.json({ global: {} });
  if (path.endsWith('/filter')) return Response.json({ filter_id: '1' });
  if (path === 'v3/capabilities') return Response.json({ capabilities: {} });
  return matrixError(404, 'M_NOT_FOUND');
};

const local = openOwnerState(Date.now);
const opened: OpenedClient[] = [];
const steps: string[] = [];

const connect = (relay: FakeRelay, accountScope = 'ann') =>
  createMessengerClient({ accountScope, relay, now: Date.now, onStep: (s) => steps.push(s) });
const synced = (): Promise<void> =>
  vi.waitFor(() => {
    expect(requests).toContain('/_matrix/client/v3/keys/upload');
    expect(requests.filter((path) => path.endsWith('/sync')).length).toBeGreaterThan(1);
  });
/** Also waits for the first sync: the SDK rejects into nowhere if it is stopped before. */
const open = async (relay: FakeRelay): Promise<OpenedClient> => {
  requests.length = 0;
  const result = await connect(relay);
  if (result.kind !== 'open') throw new Error(`not open: ${result.kind}`);
  opened.push(result.client);
  await synced();
  return result.client;
};
const databases = async (): Promise<readonly string[]> =>
  (await indexedDB.databases()).map((d) => d.name ?? '').sort();

const consoleMethods = ['log', 'trace', 'debug', 'info', 'warn', 'error'] as const;
let spies: { mock: { calls: unknown[][] } }[] = [];

beforeEach(() => {
  vi.stubGlobal('navigator', { locks: fakeLocks() });
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', fakeStorage());
  vi.stubGlobal('fetch', homeserver);
  spies = consoleMethods.map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
  isTokenKnown = true;
  requests.length = 0;
  steps.length = 0;
});
afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
  expect(spies.flatMap((s) => s.mock.calls)).toEqual([]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('createMessengerClient', () => {
  it('opens, syncs, and stores no token', async () => {
    await open(fakeRelay(session(D1)));
    expect(steps).toEqual(['opening', 'connecting']);
    expect(await local.hasNote()).toBe(true);
    expect(await databases()).toEqual([
      'dayflow-messenger',
      `dayflow-messenger-${D1}-chat`,
      `dayflow-messenger-${D1}::matrix-sdk-crypto`,
      `dayflow-messenger-${D1}::matrix-sdk-crypto-meta`,
    ]);

    const stored: Buffer[] = [];
    for (const name of await databases()) {
      const db = await promised(indexedDB.open(name));
      for (const store of db.objectStoreNames) {
        const all = db.transaction(store).objectStore(store);
        for (const value of [
          ...(await promised(all.getAll())),
          ...(await promised(all.getAllKeys())),
        ]) {
          // A CryptoKey cannot be serialized; it is not extractable either.
          const { wrapped, ...rest } = Object(value) as { wrapped?: { data: ArrayBuffer } };
          stored.push(serialize(typeof value === 'object' ? { ...rest, d: wrapped?.data } : value));
        }
      }
      db.close();
    }
    const everything = Buffer.concat(stored);
    expect(everything.length).toBeGreaterThan(1000);
    expect(everything.includes(D1)).toBe(true);
    const texts = [ACCESS, REFRESH].flatMap((t) => [t, Buffer.from(t).toString('base64')]);
    for (const text of texts) {
      expect(everything.includes(text)).toBe(false);
      expect(localStorage.getItem('dayflow-messenger-note')).toBe('on');
      expect(localStorage).toHaveLength(1);
    }
  });

  it('opens the same store again for the same device', async () => {
    const first = await open(fakeRelay(session(D1)));
    await first.close();
    expect(await first.closed).toBe('closed');
    const before = await databases();
    const relay = fakeRelay(session(D1));
    await open(relay);
    expect(relay.asked).toEqual([D1]);
    expect(await databases()).toEqual(before);
  });

  it('lets one tab in at a time', async () => {
    const first = await open(fakeRelay(session(D1)));
    const relay = fakeRelay(session(D1));
    const second = await connect(relay);
    if (second.kind !== 'other_tab') throw new Error(second.kind);
    expect(relay.asked).toEqual([]);
    await first.close();
    await second.whenFree;
    await open(relay);
  });

  it('keeps the old store after a mismatch and opens a new one beside it', async () => {
    const first = await open(fakeRelay(session(D1)));
    await first.conversations.setDraft('!room', 'not sent yet');
    await first.close();
    const relay = fakeRelay({ kind: 'mismatch' }, session(D2));
    const second = await open(relay);
    expect(await second.conversations.draft('!room')).toBe('not sent yet');
    expect(second.unsent.getSnapshot()).toEqual({ messages: 0, drafts: 1 });
    expect(relay.asked).toEqual([D1, null]);
    expect((await local.kept('ann')).map((d) => d.deviceId)).toEqual([D1]);
    expect((await local.current('ann'))?.deviceId).toBe(D2);
    expect(await databases()).toHaveLength(6);
  });

  it('does not use the ID of a device whose store the browser deleted', async () => {
    await (await open(fakeRelay(session(D1)))).close();
    for (const name of await databases()) {
      if (name.includes('::')) await promised(indexedDB.deleteDatabase(name));
    }
    const relay = fakeRelay(session(D2));
    await open(relay);
    expect(relay.asked).toEqual([null]);
    expect(await local.kept('ann')).toEqual([]);
  });

  /** Gives the store of D1 a key that does not open it: what a damaged entry looks like. */
  const damageKey = async (change: (wrapped: WrappedKey) => WrappedKey): Promise<void> => {
    const { wrapped } = await newStoreKey();
    const db = await promised(indexedDB.open('dayflow-messenger', 1));
    const stores = db.transaction('stores', 'readwrite').objectStore('stores');
    const entry: unknown = await promised(stores.get(['ann', D1]));
    await promised(stores.put({ ...(entry as object), wrapped: change(wrapped) }, ['ann', D1]));
    db.close();
  };
  const encryptionStores = async (): Promise<readonly string[]> =>
    (await databases()).filter((name) => name.includes('::'));

  it.each([
    ['another key', (wrapped: WrappedKey) => wrapped],
    [
      'a key that cannot be read',
      (wrapped: WrappedKey) => ({ ...wrapped, data: new ArrayBuffer(48) }),
    ],
  ])('keeps a store with %s, and opens a new device beside it', async (_name, change) => {
    await (await open(fakeRelay(session(D1)))).close();
    const before = await encryptionStores();
    await damageKey(change);

    const relay = fakeRelay(session(D1), session(D2));
    const client = await open(relay);
    expect(relay.asked).toEqual([D1, null]);
    expect((await local.current('ann'))?.deviceId).toBe(D2);
    expect((await local.kept('ann')).map((d) => d.deviceId)).toEqual([D1]);
    expect(await encryptionStores()).toEqual(expect.arrayContaining([...before]));
    expect(client.keys.hasKeptStore.getSnapshot()).toBe(true);

    // The next opening is an ordinary one, with the new device.
    await client.close();
    const again = fakeRelay(session(D2));
    await open(again);
    expect(again.asked).toEqual([D2]);
    expect(await encryptionStores()).toEqual(expect.arrayContaining([...before]));
  });

  it('stays closed if the relay gives no new device for a store that cannot be opened', async () => {
    await (await open(fakeRelay(session(D1)))).close();
    const before = await databases();
    await damageKey((wrapped) => wrapped);

    const relay = fakeRelay(session(D1), { kind: 'unreachable', retryAfterMs: null });
    expect(await connect(relay)).toEqual({ kind: 'unavailable' });
    expect(await databases()).toEqual(before);
    expect((await local.current('ann'))?.deviceId).toBe(D1);
  });

  it.each([
    ['refused', { kind: 'refused' }],
    ['unreachable', { kind: 'unreachable', retryAfterMs: null }],
  ] as const)('stays closed and deletes nothing when %s', async (_name, answer) => {
    await (await open(fakeRelay(session(D1)))).close();
    const before = await databases();
    expect(await connect(fakeRelay(answer))).toEqual({ kind: 'unavailable' });
    expect(await databases()).toEqual(before);
    expect((await local.current('ann'))?.deviceId).toBe(D1);
    // The lock is free again.
    await open(fakeRelay(session(D1)));
  });

  it('keeps the store after an unclear end and deletes it after a certain one', async () => {
    await (await open(fakeRelay(session(D1)))).close();
    expect(await connect(fakeRelay({ kind: 'signed_out' }))).toEqual({ kind: 'signed_out' });
    expect(await local.holdsStore('ann')).toBe(true);
    expect(await local.endedAt()).not.toBeNull();
    expect(await connect(fakeRelay({ kind: 'ended' }))).toEqual({ kind: 'ended' });
    expect(await databases()).toEqual([]);
  });

  it('handles an interrupted sign-out before anything else', async () => {
    await local.setSignOutMark({ scope: 'ann', isCertain: false });
    const relay = fakeRelay(session(D1));
    expect(await connect(relay)).toEqual({ kind: 'unavailable' });
    expect(relay.asked).toEqual([]);
  });

  it('releases the lock when a step fails', async () => {
    vi.stubGlobal('localStorage', undefined);
    expect(await connect(fakeRelay(session(D1)))).toEqual({ kind: 'unavailable' });
    vi.stubGlobal('localStorage', fakeStorage());
    await open(fakeRelay(session(D1)));
  });
});

describe('the end of a running client', () => {
  it('unclear: closes, keeps the store and notes the time', async () => {
    const client = await open(fakeRelay(session(D1), { kind: 'signed_out' }));
    isTokenKnown = false;
    expect(await client.closed).toBe('signed_out');
    expect(await local.holdsStore('ann')).toBe(true);
    expect(await local.endedAt()).not.toBeNull();
  });

  it('certain: deletes everything', async () => {
    const client = await open(fakeRelay(session(D1), { kind: 'ended' }));
    isTokenKnown = false;
    expect(await client.closed).toBe('ended');
    expect(await databases()).toEqual([]);
    // It names nobody, and lets the app say why the messages are gone.
    expect(await local.hasNote()).toBe(true);
  });

  it('by wipe: deletes everything and lets others in', async () => {
    const client = await open(fakeRelay(session(D1)));
    await client.wipe();
    expect(await client.closed).toBe('closed');
    expect(await databases()).toEqual([]);
    await open(fakeRelay(session(D2)));
  });

  it('by a sign-out in another tab: lets go, and then nothing is left', async () => {
    const client = await open(fakeRelay(session(D1)));
    client.pauseSending(true);
    await wipeLocalData('ben');
    expect(await local.holdsStore('ann')).toBe(true);
    await wipeLocalData('ann');
    expect(await client.closed).toBe('closed');
    expect(await databases()).toEqual([]);
    expect(localStorage).toHaveLength(0);
  });

  it('is not deleted under a tab that does not let go, and can be later', async () => {
    await (await open(fakeRelay(session(D1)))).close();
    const other = await takeOwnership('ann');
    if (other.kind !== 'owner') throw new Error(other.kind);
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    await expect(wipeLocalData('ann')).rejects.toThrow();
    expect(await local.holdsStore('ann')).toBe(true);
    timeout.mockRestore();
    await other.release();
    await wipeLocalData('ann');
    expect(await databases()).toEqual([]);
  });

  it('by close: no request leaves afterwards', async () => {
    const client = await open(fakeRelay(session(D1)));
    await client.close();
    const count = requests.length;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(requests).toHaveLength(count);
  });
});
