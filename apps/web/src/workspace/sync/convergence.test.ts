/**
 * The PRD's sync test: three devices, 200 random orders of edits and syncs, one result. Runs the real
 * content database, engine and encryption; only the network is replaced.
 */

import type { Db } from '@dayflow/store';
import {
  DamagedError,
  MAX_CHANGE_BYTES,
  type OpenVault,
  openKeys,
  RewoundError,
  type SyncRemote,
  syncChanges,
  syncFiles,
  TooLargeError,
  takeReadable,
  type VaultKeys,
} from '@dayflow/sync';
import { beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  COMPACT_AT,
  type ContentHandler,
  createContentHandler,
} from '../../content-host/content-ops';
import type {
  ContentExport,
  ContentOpType,
  PageBodyUpdate,
} from '../../content-host/content-protocol';
import { BODY_FIELD } from '../../content-host/page-body';
import { makePage } from '../../content-host/page-fixtures.test-support';
import type { PageRecord } from '../../content-host/page-types';
import { makeTask } from '../../content-host/task-fixtures.test-support';
import type { TaskRecord } from '../../content-host/task-types';
import { openMigratedContentDb } from '../../store-host/node-db.test-support';
import { selectTasks } from '../tasks/taskModel';
import { createLocalPort } from './localPort';

const SCOPE = 'account:sync@example.com';
const VAULT: OpenVault = {
  id: '6f1c1d1e-0000-4000-8000-000000000001',
  secret: new Uint8Array(32).fill(7),
};
let keys: VaultKeys;
beforeAll(async () => {
  keys = await openKeys(VAULT.id, VAULT.secret);
});

/** Repeatable random numbers, so a failing order can be run again. */
const seeded = (seed: number) => {
  let a = seed + 1;
  const next = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return { next, pick: <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)] as T };
};

/** The relay's rules, with small pages so that paging is exercised. */
const fakeRelay = () => {
  let items: { seq: number; doc: string; data: Uint8Array }[] = [];
  let last = 0;
  let snapshots = 0;
  const files = new Map<string, Uint8Array>();
  const remote: SyncRemote = {
    pull: async (after) => ({
      items: items.filter((i) => i.seq > after).slice(0, 3),
      lastSeq: last,
    }),
    push: async (added) => {
      const first = last + 1;
      items = [...items, ...added.map((i, n) => ({ ...i, seq: first + n }))];
      last += added.length;
      // Counted high, so that devices merge a document's changes after four instead of 64.
      const counts = Object.fromEntries(
        added.map(({ doc }) => [doc, items.filter((i) => i.doc === doc).length * 16]),
      );
      return { first, last, counts };
    },
    snapshot: async (item, upTo) => {
      snapshots += 1;
      items = [
        ...items.filter((i) => i.doc !== item.doc || i.seq > upTo),
        { ...item, seq: ++last },
      ];
    },
    listFiles: async () => [...files.keys()],
    getFile: async (tag) => files.get(tag) ?? null,
    putFile: async (tag, data) => void files.set(tag, data),
    deleteFile: async (tag) => void files.delete(tag),
  };
  return { remote, files, items: () => items, snapshots: () => snapshots };
};

const device = async (name: string) => {
  const db: Db = await openMigratedContentDb();
  const bytes = new Map<string, Blob>();
  let now = 10_000_000;
  let n = 0;
  const open = (): ContentHandler =>
    createContentHandler(
      db,
      { now: () => now },
      {
        write: async (id, file) => void bytes.set(id, file),
        remove: async (id) => void bytes.delete(id),
      },
    );
  let h = open();
  const call = async <T>(type: ContentOpType, payload: object = {}): Promise<T> =>
    (await h.handle(type, { scope: SCOPE, ...payload })) as T;
  const run = (type: 'task-mutate' | 'page-mutate', command: object) =>
    call(type, { opId: `${name}-${++n}`, command });
  const local = createLocalPort(
    (type, payload) => call(type, payload as object),
    SCOPE,
    VAULT.id,
    async (id) => bytes.get(id) ?? null,
  );
  const write = async (id: string, words: string, fileId?: string): Promise<void> => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, (await call<PageBodyUpdate>('page-read', { id, since: null })).update);
    const since = Y.encodeStateVector(doc);
    const p = new Y.XmlElement(fileId === undefined ? 'paragraph' : 'attachment');
    if (fileId === undefined) p.insert(0, [new Y.XmlText(words)]);
    else p.setAttribute('fileId', fileId);
    doc.getXmlFragment(BODY_FIELD).push([p]);
    const update = Y.encodeStateAsUpdate(doc, since);
    await call('page-update', { opId: `${name}-${++n}`, id, update, formatVersion: 1 });
  };
  /** Delete a page's text. */
  const clear = async (id: string): Promise<void> => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, (await call<PageBodyUpdate>('page-read', { id, since: null })).update);
    const since = Y.encodeStateVector(doc);
    const body = doc.getXmlFragment(BODY_FIELD);
    body.delete(0, body.length);
    const update = Y.encodeStateAsUpdate(doc, since);
    await call('page-update', { opId: `${name}-${++n}`, id, update, formatVersion: 1 });
  };
  return {
    clear,
    name,
    db,
    bytes,
    local,
    call,
    run,
    write,
    tasks: () => call<readonly TaskRecord[]>('tasks-list'),
    pages: () => call<readonly PageRecord[]>('pages-list'),
    wait: (ms: number) => {
      now += ms;
    },
    restart: () => {
      h = open();
    },
    sync: (remote: SyncRemote) => syncChanges(local, remote, keys),
    syncFiles: (remote: SyncRemote) => syncFiles(local, remote, keys),
    start: () => call('sync-start', { vaultId: VAULT.id }),
  };
};
type Device = Awaited<ReturnType<typeof device>>;

/** Everything a user can see, in one comparable value. */
const seen = async (d: Device): Promise<unknown> => {
  const out = await d.call<ContentExport>('content-export');
  const byId = <T extends { id: string }>(all: readonly T[]) =>
    [...all].sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    tasks: byId(out.tasks),
    pages: byId(await d.pages()),
    bodies: Object.fromEntries(out.pages.map((p) => [p.record.id, p.body])),
    found: (await d.call<readonly { id: string }[]>('pages-search', { query: 'word' }))
      .map((hit) => hit.id)
      .sort(),
  };
};

const randomEdit = async (d: Device, r: ReturnType<typeof seeded>, n: number): Promise<void> => {
  const [tasks, pages] = [await d.tasks(), await d.pages()];
  const id = `${d.name}${n}`;
  switch (r.pick(['task', 'title', 'done', 'page', 'write', 'write', 'trash', 'rename'] as const)) {
    case 'task':
      await d.run('task-mutate', { op: 'create', task: makeTask({ id, title: id }) });
      return;
    case 'title':
      if (tasks.length === 0) return;
      await d.run('task-mutate', { op: 'patch', id: r.pick(tasks).id, patch: { title: `t${id}` } });
      return;
    case 'done':
      if (tasks.length === 0) return;
      await d.run('task-mutate', { op: 'patch', id: r.pick(tasks).id, patch: { doneAt: n } });
      return;
    case 'page':
      await d.run('page-mutate', { op: 'create', page: makePage({ id, title: id }) });
      return;
    case 'write':
      if (pages.length > 0) await d.write(r.pick(pages).id, `word ${id}`);
      return;
    case 'trash':
      if (pages.length > 0) await d.run('page-mutate', { op: 'trash', id: r.pick(pages).id });
      return;
    case 'rename':
      if (pages.length === 0) return;
      await d.run('page-mutate', { op: 'patch', id: r.pick(pages).id, patch: { title: `p${id}` } });
  }
};

describe('three devices', () => {
  it('end the same after 200 random orders of edits, syncs and lost replies', async () => {
    let snapshots = 0;
    for (let seed = 0; seed < 200; seed += 1) {
      const r = seeded(seed);
      const relay = fakeRelay();
      const devices = [await device('a'), await device('b'), await device('c')];
      // One of them has content from before sync was turned on.
      await randomEdit(devices[0] as Device, r, 900);
      for (const d of devices) await d.start();
      /** Another device gets in between a device's reading and its writing. */
      const interrupt = async (): Promise<void> => {
        if (r.next() < 0.4) await r.pick(devices).sync(relay.remote);
      };
      const real: SyncRemote = {
        ...relay.remote,
        push: async (items) => {
          await interrupt();
          const done = await relay.remote.push(items);
          // The relay did it, but the device never heard.
          if (r.next() < 0.3) throw new Error('connection lost');
          return done;
        },
        snapshot: async (item, upTo) => {
          await interrupt();
          await relay.remote.snapshot(item, upTo);
        },
      };
      for (let n = 0; n < 24; n += 1) {
        const d = r.pick(devices);
        const what = r.next();
        if (what < 0.62) await randomEdit(d, r, n);
        else if (what < 0.92) await d.sync(real).catch(() => undefined);
        else d.restart();
      }
      for (const d of [...devices, ...devices]) await d.sync(relay.remote);
      const [a, b, c] = await Promise.all(devices.map(seen));
      expect(b, `order ${seed}`).toEqual(a);
      expect(c, `order ${seed}`).toEqual(a);
      // What is on disk is the same as what was in memory, and a device that joins last agrees.
      for (const d of devices) {
        d.restart();
        expect(await seen(d), `${d.name} reloaded, order ${seed}`).toEqual(a);
      }
      const late = await device('late');
      await late.start();
      await late.sync(relay.remote);
      late.restart();
      expect(await seen(late), `late, order ${seed}`).toEqual(a);
      late.db.close();
      for (const d of devices) d.db.close();
      snapshots += relay.snapshots();
    }
    expect(snapshots).toBeGreaterThan(100);
  }, 120_000);

  const pair = async () => {
    const relay = fakeRelay();
    const [a, b] = [await device('a'), await device('b')];
    await a.start();
    await b.start();
    const both = async (): Promise<void> => {
      for (const d of [a, b, a, b]) {
        await d.sync(relay.remote);
        await d.syncFiles(relay.remote);
      }
    };
    return { relay, a, b, both };
  };

  it('keeps both edits to different fields, and shows tasks that end up inside one another', async () => {
    const { a, b, both } = await pair();
    await a.run('task-mutate', { op: 'create', task: makeTask({ id: 't1', title: 'One' }) });
    await a.run('task-mutate', { op: 'create', task: makeTask({ id: 't2', title: 'Two' }) });
    await both();
    await a.run('task-mutate', { op: 'patch', id: 't1', patch: { title: 'Uno', parentId: 't2' } });
    await b.run('task-mutate', { op: 'patch', id: 't1', patch: { priority: 'high' } });
    await b.run('task-mutate', { op: 'patch', id: 't2', patch: { parentId: 't1' } });
    await both();
    for (const d of [a, b]) {
      const tasks = await d.tasks();
      expect(tasks.find((t) => t.id === 't1')).toMatchObject({ title: 'Uno', priority: 'high' });
      expect(selectTasks(tasks, 'all', '2026-12-23')).toHaveLength(2);
    }
  });

  it('stores a change that arrives before the one it builds on', async () => {
    const [a, b] = [await device('a'), await device('b')];
    await a.start();
    await b.start();
    const next = async () => {
      const { changes, upTo } = await a.local.outgoing([]);
      await a.local.sent(['tasks'], upTo ?? 0, null);
      return changes;
    };
    await a.run('task-mutate', { op: 'create', task: makeTask({ id: 't1', title: 'old' }) });
    const first = await next();
    await a.run('task-mutate', { op: 'patch', id: 't1', patch: { title: 'new' } });
    const second = await next();
    await b.local.apply(second, 1);
    expect(await b.tasks()).toEqual([]);
    b.restart();
    await b.local.apply(first, 2);
    expect(await b.tasks()).toMatchObject([{ title: 'new' }]);
    b.restart();
    expect((await b.local.whole('tasks')).update).toEqual((await a.local.whole('tasks')).update);
  });

  it('indexes text that arrives before its page', async () => {
    const [a, b] = [await device('a'), await device('b')];
    await b.start();
    await a.run('page-mutate', { op: 'create', page: makePage({ id: 'p1', title: 'Plan' }) });
    await a.write('p1', 'word');
    const change = async (docId: string) => {
      await a.start();
      return { docId, update: (await a.local.whole(docId)).update };
    };
    await b.local.apply([await change('page:p1')], 1);
    expect(await b.call('pages-search', { query: 'word' })).toEqual([]);
    await b.local.apply([await change('pages')], 2);
    expect(await b.call('pages-search', { query: 'word' })).toHaveLength(1);
  });

  it('carries files, removes the ones deleted here, and restores one still used elsewhere', async () => {
    const { relay, a, b, both } = await pair();
    const id = crypto.randomUUID();
    const file = new Blob(['picture'], { type: 'image/png' });
    await a.call('attachment-add', { id, name: 'a.png', type: 'image/png', file });
    await a.run('page-mutate', { op: 'create', page: makePage({ id: 'p1' }) });
    await a.write('p1', '', id);
    await both();
    expect(await b.bytes.get(id)?.text()).toBe('picture');
    expect((await b.call<ContentExport>('content-export')).files).toMatchObject([
      { name: 'a.png' },
    ]);

    const spare = crypto.randomUUID();
    await a.call('attachment-add', { id: spare, name: 'b.png', type: 'image/png', file });
    await a.run('page-mutate', { op: 'create', page: makePage({ id: 'p2' }) });
    await both();
    expect(relay.files.size).toBe(1); // No page uses the second one.
    a.wait(400 * 86_400_000);
    await a.call('attachments-delete-unused', { ids: [spare] });
    expect(await a.local.deletedFiles()).toEqual([spare]);
    relay.files.clear();
    await both();
    expect((await a.local.outgoing([])).upTo).toBeNull();
    expect(relay.files.size).toBe(1);
  });

  it('does not send back what it received, nor anything after it is turned off', async () => {
    const { relay, a, b, both } = await pair();
    await a.run('task-mutate', { op: 'create', task: makeTask({ id: 't1' }) });
    await a.sync(relay.remote);
    const stored = relay.items().length;
    await b.sync(relay.remote);
    expect((await b.local.outgoing([])).upTo).toBeNull();
    expect(relay.items()).toHaveLength(stored);
    await a.call('sync-stop', { vaultId: VAULT.id });
    await a.run('task-mutate', { op: 'create', task: makeTask({ id: 't2' }) });
    await expect(both()).rejects.toThrow('sync has stopped');
    expect(await a.call('sync-read')).toBeNull();
    // Turning it on again sends what was written in between.
    await a.start();
    await both();
    expect(await b.tasks()).toHaveLength(2);
  });

  it('applies nothing from a batch with a damaged change', async () => {
    const { relay, a, b } = await pair();
    await a.run('task-mutate', { op: 'create', task: makeTask({ id: 't1' }) });
    await a.sync(relay.remote);
    await a.run('page-mutate', { op: 'create', page: makePage({ id: 'p1' }) });
    await a.sync(relay.remote);
    const bad: SyncRemote = {
      ...relay.remote,
      pull: async () => ({
        items: relay
          .items()
          .map((i, n) => (n === 1 ? { ...i, data: i.data.map((x) => x ^ 1) } : i)),
        lastSeq: 2,
      }),
    };
    await expect(b.sync(bad)).rejects.toThrow(DamagedError);
    expect(await b.tasks()).toEqual([]);
    expect(await b.local.position()).toBe(0);
    // Before the copy is replaced, everything else is taken in, and the damage is still noticed.
    await takeReadable(b.local, bad, keys);
    expect(await b.tasks()).toHaveLength(1);
    await expect(b.sync(bad)).rejects.toThrow(DamagedError);
  });

  it('merges a long history without sending it again', async () => {
    const { a, both } = await pair();
    await a.run('task-mutate', { op: 'create', task: makeTask({ id: 't1' }) });
    await both();
    for (let n = 0; n < COMPACT_AT; n += 1) {
      await a.run('task-mutate', { op: 'patch', id: 't1', patch: { title: `n${n}` } });
      await a.local.sent(['tasks'], Number.MAX_SAFE_INTEGER, null);
    }
    expect((await a.local.outgoing([])).upTo).toBeNull();
    await a.run('task-mutate', { op: 'patch', id: 't1', patch: { title: 'last' } });
    expect((await a.local.outgoing([])).changes).toHaveLength(1);
  });

  it('holds back only a document that is too large, and sends it once it is small again', async () => {
    const { relay, a, b } = await pair();
    await a.run('page-mutate', { op: 'create', page: makePage({ id: 'big' }) });
    await a.write('big', 'x'.repeat(MAX_CHANGE_BYTES + 1));
    await a.run('task-mutate', { op: 'create', task: makeTask({ id: 't1' }) });
    await expect(a.sync(relay.remote)).rejects.toThrow(TooLargeError);
    await b.sync(relay.remote);
    expect(await b.tasks()).toHaveLength(1);
    expect(await b.pages()).toHaveLength(1);
    await a.clear('big');
    await a.write('big', 'word');
    await a.sync(relay.remote);
    expect((await a.local.outgoing([])).upTo).toBeNull();
    await b.sync(relay.remote);
    expect(await seen(b)).toEqual(await seen(a));
  });

  it('lets a full account make room and still get its files', async () => {
    const { relay, a, b, both } = await pair();
    const file = new Blob(['picture'], { type: 'image/png' });
    const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
    await a.call('attachment-add', { id: first, name: 'a.png', type: 'image/png', file });
    await a.run('page-mutate', { op: 'create', page: makePage({ id: 'p1' }) });
    await a.write('p1', '', first);
    await a.sync(relay.remote);
    await a.syncFiles(relay.remote);
    await b.sync(relay.remote);
    await b.call('attachment-add', { id: second, name: 'b.png', type: 'image/png', file });
    await b.write('p1', '', second);
    let full = true;
    const remote: SyncRemote = {
      ...relay.remote,
      push: async (items) => {
        if (full) throw new Error('full');
        return relay.remote.push(items);
      },
      putFile: async (tag, data) => {
        if (full) throw new Error('full');
        await relay.remote.putFile(tag, data);
      },
      deleteFile: async (tag) => {
        full = false;
        await relay.remote.deleteFile(tag);
      },
    };
    await expect(b.syncFiles(remote)).rejects.toThrow('full');
    expect(b.bytes.has(first)).toBe(true);
    await expect(b.sync(remote)).rejects.toThrow('full');
    // A deletion made while sync was off counts too.
    await b.call('sync-stop', { vaultId: VAULT.id });
    const spare = crypto.randomUUID();
    await b.call('attachment-add', { id: spare, name: 'c.png', type: 'image/png', file });
    b.wait(400 * 86_400_000);
    await b.call('attachments-delete-unused', { ids: [spare] });
    await b.start();
    await b.sync(remote);
    expect(full).toBe(false);
    await both();
    expect(await a.bytes.get(second)?.text()).toBe('picture');
  });

  it('still uploads files, and reports it, when another one is damaged', async () => {
    const { relay, a, b } = await pair();
    const file = new Blob(['picture'], { type: 'image/png' });
    const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
    await a.call('attachment-add', { id: first, name: 'a.png', type: 'image/png', file });
    await a.run('page-mutate', { op: 'create', page: makePage({ id: 'p1' }) });
    await a.write('p1', '', first);
    await a.sync(relay.remote);
    await a.syncFiles(relay.remote);
    for (const [tag, data] of relay.files)
      relay.files.set(
        tag,
        data.map((x) => x ^ 1),
      );
    await b.sync(relay.remote);
    await b.call('attachment-add', { id: second, name: 'b.png', type: 'image/png', file });
    await b.write('p1', '', second);
    await expect(b.syncFiles(relay.remote)).rejects.toThrow(DamagedError);
    expect(relay.files.size).toBe(2);
    // Damage is what counts, also when the upload is refused.
    const full = { ...relay.remote, listFiles: async () => [...relay.files.keys()].slice(0, 1) };
    const putFile = async (): Promise<void> => Promise.reject(new Error('full'));
    await expect(b.syncFiles({ ...full, putFile })).rejects.toThrow(DamagedError);
  });

  it('keeps the synced copy of a deleted file that a page uses again', async () => {
    const { a } = await pair();
    const id = crypto.randomUUID();
    const file = new Blob(['x'], { type: 'image/png' });
    await a.call('attachment-add', { id, name: 'a.png', type: 'image/png', file });
    a.wait(400 * 86_400_000);
    await a.call('attachments-delete-unused', { ids: [id] });
    await a.run('page-mutate', { op: 'create', page: makePage({ id: 'p1' }) });
    await a.write('p1', '', id);
    expect(await a.local.deletedFiles()).toEqual([]);
  });

  it('notices a relay that was set back to an older copy', async () => {
    const { relay, a, b } = await pair();
    await a.run('task-mutate', { op: 'create', task: makeTask({ id: 't1' }) });
    await a.sync(relay.remote);
    await expect(a.sync(fakeRelay().remote)).rejects.toThrow(RewoundError);
    await b.sync(relay.remote);
    expect(await b.tasks()).toHaveLength(1);
  });
});
