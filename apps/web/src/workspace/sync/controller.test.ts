import type { OpenVault, SyncRemote, VaultRecord } from '@dayflow/sync';
import { newRecoveryCode, WrongSecretError } from '@dayflow/sync';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { ContentChange } from '../../content-host/content-client';
import { createContentHandler } from '../../content-host/content-ops';
import type { ContentOpType } from '../../content-host/content-protocol';
import { BODY_FIELD } from '../../content-host/page-body';
import { makePage } from '../../content-host/page-fixtures.test-support';
import { makeTask } from '../../content-host/task-fixtures.test-support';
import type { TaskRecord } from '../../content-host/task-types';
import { openMigratedContentDb } from '../../store-host/node-db.test-support';
import { RelayApiError } from '../api/relayClient';
import {
  AFTER_EDIT_MS,
  ALL_FILES_MS,
  createSyncController,
  LossError,
  POLL_MS,
} from './controller';
import type { VaultApi } from './remotePort';
import type { SyncStatus } from './syncStatus';

const SCOPE = 'account:a@example.com';
const PASS = 'four unrelated words here';

/** One account on the relay. */
const relay = () => {
  let vault: VaultRecord | null = null;
  let items: { seq: number; doc: string; data: Uint8Array }[] = [];
  const state = { online: true, pulls: 0, full: false, damaged: false, lists: 0 };
  const guard = (id?: string): void => {
    if (!state.online) throw new TypeError('Failed to fetch');
    if (id !== undefined && vault?.id !== id) throw new RelayApiError(409, 'VAULT_CHANGED', 'x');
  };
  const vaults: VaultApi = {
    read: async () => {
      guard();
      return vault;
    },
    put: async (record, replaces) => {
      guard();
      if ((vault?.id ?? null) !== replaces) throw new RelayApiError(409, 'VAULT_CHANGED', 'x');
      vault = record;
      items = [];
    },
    remove: async (id) => {
      guard(id);
      vault = null;
      items = [];
    },
    open: (id): SyncRemote => ({
      pull: async (after) => {
        guard(id);
        state.pulls += 1;
        const next = items.filter((i) => i.seq > after);
        return {
          items: state.damaged ? next.map((i) => ({ ...i, data: i.data.slice(1) })) : next,
          lastSeq: items.length,
        };
      },
      push: async (added) => {
        guard(id);
        if (state.full) throw new RelayApiError(413, 'SYNC_FULL', 'x');
        const first = items.length + 1;
        items = [...items, ...added.map((i, n) => ({ ...i, seq: first + n }))];
        return { first, last: items.length, counts: {} };
      },
      snapshot: async () => guard(id),
      listFiles: async () => {
        state.lists += 1;
        return [];
      },
      getFile: async () => null,
      putFile: async () => undefined,
      deleteFile: async () => undefined,
    }),
  };
  /** Restore an older copy. */
  const rewind = (): void => {
    items = items.slice(0, 1);
  };
  return { vaults, state, rewind };
};

const device = async (vaults: VaultApi) => {
  const h = createContentHandler(
    await openMigratedContentDb(),
    { now: () => Date.now() },
    { write: async () => undefined, remove: async () => undefined },
  );
  const listeners = new Set<(c: ContentChange) => void>();
  const request = async <T>(type: ContentOpType, payload: unknown): Promise<T> =>
    (await h.handle(type, payload)) as T;
  let held: OpenVault | null = null;
  let status: SyncStatus = { kind: 'unknown' };
  let visible = true;
  const controller = createSyncController({
    scope: SCOPE,
    content: {
      request,
      subscribe: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
    vaults,
    keys: {
      load: async () => held,
      save: async (_, vault) => {
        held = vault;
      },
      remove: async () => {
        held = null;
      },
    },
    readBytes: async () => null,
    alone: (work) => work(),
    visible: () => visible,
    now: () => Date.now(),
    onStatus: (next) => {
      status = next;
    },
  });
  return {
    controller,
    add: async (id: string) => {
      const command = { op: 'create', task: makeTask({ id }) };
      await request('task-mutate', { scope: SCOPE, opId: crypto.randomUUID(), command });
      for (const fn of listeners) fn({ scope: SCOPE, topic: 'tasks', id: null });
    },
    /** A page with a file on it. */
    addFile: async () => {
      const at = { scope: SCOPE, opId: crypto.randomUUID() };
      const [id, page] = [crypto.randomUUID(), makePage({ id: 'p1' })];
      const file = new Blob(['x'], { type: 'image/png' });
      await request('attachment-add', { ...at, id, name: 'a.png', type: 'image/png', file });
      await request('page-mutate', { ...at, command: { op: 'create', page } });
      const doc = new Y.Doc();
      const node = new Y.XmlElement('attachment');
      node.setAttribute('fileId', id);
      doc.getXmlFragment(BODY_FIELD).push([node]);
      const update = Y.encodeStateAsUpdate(doc);
      const opId = crypto.randomUUID();
      await request('page-update', { ...at, opId, id: 'p1', update, formatVersion: 1 });
    },
    ids: async () =>
      (await request<readonly TaskRecord[]>('tasks-list', { scope: SCOPE }))
        .map((t) => t.id)
        .sort(),
    status: () => status,
    hasKey: () => held !== null,
    hide: () => {
      visible = false;
    },
  };
};

describe('sync controller', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const pair = async () => {
    const server = relay();
    const [a, b] = [await device(server.vaults), await device(server.vaults)];
    await a.add('from-a');
    await b.add('from-b');
    await a.controller.refresh();
    return { ...server, a, b };
  };

  it('is off until set up, then joins a second device by passphrase', async () => {
    const { a, b } = await pair();
    expect(a.status()).toEqual({ kind: 'off' });
    await a.controller.setUp(PASS, newRecoveryCode(), 'new');
    expect(a.status()).toMatchObject({ kind: 'on', problem: null });
    await b.controller.refresh();
    expect(b.status()).toEqual({ kind: 'locked', replaced: false });
    await expect(b.controller.unlock('not the passphrase')).rejects.toThrow(WrongSecretError);
    expect(b.hasKey()).toBe(false);
    await b.controller.unlock(PASS);
    await a.controller.refresh();
    expect(await a.ids()).toEqual(['from-a', 'from-b']);
    expect(await b.ids()).toEqual(['from-a', 'from-b']);
  });

  it('syncs shortly after an edit, even while edits keep coming, and rests when hidden', async () => {
    const { a, state } = await pair();
    await a.controller.setUp(PASS, newRecoveryCode(), 'new');
    state.pulls = 0;
    for (let n = 0; n < 4; n += 1) {
      await a.add(`t${n}`);
      await vi.advanceTimersByTimeAsync(AFTER_EDIT_MS - 500);
    }
    await vi.waitFor(() => expect(state.pulls).toBeGreaterThan(0));
    await a.controller.refresh();
    state.pulls = 0;
    await vi.advanceTimersByTimeAsync(POLL_MS + 1);
    await vi.waitFor(() => expect(state.pulls).toBe(1));
    await a.controller.refresh();
    a.hide();
    state.pulls = 0;
    await vi.advanceTimersByTimeAsync(POLL_MS * 4);
    expect(state.pulls).toBe(0);
    a.controller.dispose();
  });

  it('asks for the new passphrase after it changed, and loses nothing', async () => {
    const { a, b } = await pair();
    const code = newRecoveryCode();
    await a.controller.setUp(PASS, code, 'new');
    await b.controller.unlock(code);
    await b.add('written-offline');
    await a.controller.setUp('another set of words', newRecoveryCode(), 'replace');
    await b.controller.refresh();
    expect(b.status()).toEqual({ kind: 'locked', replaced: true });
    expect(b.hasKey()).toBe(false);
    await expect(b.controller.unlock(code)).rejects.toThrow(WrongSecretError);
    await b.controller.unlock('another set of words');
    await a.controller.refresh();
    expect(await a.ids()).toEqual(['from-a', 'from-b', 'written-offline']);
    expect(await b.ids()).toEqual(['from-a', 'from-b', 'written-offline']);
  });

  it('takes in what only the synced copy has before replacing it', async () => {
    const { a, b } = await pair();
    await a.controller.setUp(PASS, newRecoveryCode(), 'new');
    await b.controller.unlock(PASS);
    await a.controller.setUp('another set of words', newRecoveryCode(), 'replace');
    expect(await a.ids()).toEqual(['from-a', 'from-b']);
  });

  it('pauses without a connection and carries on', async () => {
    const { a, state } = await pair();
    await a.controller.setUp(PASS, newRecoveryCode(), 'new');
    state.online = false;
    await a.controller.refresh();
    expect(a.status()).toMatchObject({ kind: 'on', problem: 'offline' });
    await expect(
      a.controller.setUp('another set of words', newRecoveryCode(), 'replace'),
    ).rejects.toThrow();
    expect(a.hasKey()).toBe(true);
    state.online = true;
    await a.controller.refresh();
    expect(a.status()).toMatchObject({ kind: 'on', problem: null });
  });

  it('stops here only, or everywhere when the copy is deleted, and keeps the content', async () => {
    const { a, b } = await pair();
    await a.controller.setUp(PASS, newRecoveryCode(), 'new');
    await b.controller.unlock(PASS);
    await b.controller.stopHere();
    expect(b.status()).toEqual({ kind: 'locked', replaced: false });
    expect(b.hasKey()).toBe(false);
    await b.controller.unlock(PASS);
    await a.controller.deleteCopy();
    expect(a.status()).toEqual({ kind: 'off' });
    await b.controller.refresh();
    expect(b.status()).toEqual({ kind: 'off' });
    expect(await b.ids()).toEqual(['from-a', 'from-b']);
  });

  it('checks the files again now and then, even when nothing changed', async () => {
    const { a, state } = await pair();
    await a.addFile();
    await a.controller.setUp(PASS, newRecoveryCode(), 'new');
    state.lists = 0;
    await a.controller.refresh();
    expect(state.lists).toBe(0);
    vi.setSystemTime(Date.now() + ALL_FILES_MS);
    await a.controller.refresh();
    expect(state.lists).toBe(1);
  });

  it('never replaces a copy that another device made in the meantime', async () => {
    const { a, b } = await pair();
    await b.controller.refresh();
    expect(b.status()).toEqual({ kind: 'off' });
    await a.controller.setUp(PASS, newRecoveryCode(), 'new');
    await b.controller.setUp('another set of words', newRecoveryCode(), 'new');
    expect(b.status()).toMatchObject({ kind: 'locked' });
    await b.controller.unlock(PASS);
    await a.controller.refresh();
    expect(a.status()).toMatchObject({ kind: 'on', problem: null });
  });

  it('asks before replacing a copy it cannot fully read', async () => {
    const { a, b, state } = await pair();
    await a.controller.setUp(PASS, newRecoveryCode(), 'new');
    await b.controller.unlock(PASS);
    state.damaged = true;
    const words = 'another set of words';
    await expect(a.controller.setUp(words, newRecoveryCode(), 'replace')).rejects.toThrow(
      LossError,
    );
    state.damaged = false;
    await b.controller.refresh();
    expect(b.status()).toMatchObject({ kind: 'on', problem: null });
    state.damaged = true;
    await a.controller.setUp(words, newRecoveryCode(), 'replace-anyway').catch(() => undefined);
    state.damaged = false;
    await a.controller.refresh();
    expect(a.status()).toMatchObject({ kind: 'on', problem: null });
  });

  it('takes in the old copy before replacing it, also when the account is full', async () => {
    const { a, b, state } = await pair();
    await a.controller.setUp(PASS, newRecoveryCode(), 'new');
    await b.controller.unlock(PASS);
    await a.add('one-more');
    state.full = true;
    await a.controller.refresh();
    expect(a.status()).toMatchObject({ kind: 'on', problem: 'full' });
    await a.controller.setUp('another set of words', newRecoveryCode(), 'replace');
    expect(await a.ids()).toEqual(['from-a', 'from-b', 'one-more']);
  });

  it('sends everything again when the server was restored from a backup', async () => {
    const { a, b, rewind, vaults } = await pair();
    await a.controller.setUp(PASS, newRecoveryCode(), 'new');
    await b.controller.unlock(PASS);
    await b.add('later');
    await b.controller.refresh();
    await a.controller.refresh();
    rewind();
    await a.controller.refresh();
    await b.controller.refresh();
    expect(a.status()).toMatchObject({ kind: 'on', problem: null });
    const late = await device(vaults);
    await late.controller.unlock(PASS);
    expect(await late.ids()).toEqual(['from-a', 'from-b', 'later']);
  });
});
