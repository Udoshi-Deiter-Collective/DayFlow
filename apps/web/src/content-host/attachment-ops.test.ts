import { type Db, listAttachmentsUntil } from '@dayflow/store';
import { beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openMigratedContentDb } from '../store-host/node-db.test-support';
import type { FileStore } from './attachment-files';
import { MAX_FILE_BYTES, UNUSED_AFTER_MS } from './attachment-types';
import { type ContentHandler, createContentHandler } from './content-ops';
import type { ContentExport, ContentOpType } from './content-protocol';
import { BODY_FIELD } from './page-body';
import { makePage } from './page-fixtures.test-support';

const NOW = 10 * UNUSED_AFTER_MS;
const FILE_A = '00000000-0000-4000-8000-00000000000a';
const FILE_B = '00000000-0000-4000-8000-00000000000b';
let nowMs = NOW;
let db: Db;
let h: ContentHandler;
let stored: Map<string, Blob>;
let failWrite = false;
let writes = 0;
let n = 0;

const files: FileStore = {
  write: async (id, file) => {
    writes += 1;
    if (failWrite) throw new Error('disk full');
    stored.set(id, file);
  },
  remove: async (id) => {
    stored.delete(id);
  },
};
const call = <T>(type: ContentOpType, payload: object = {}, scope = 'guest'): T =>
  h.handle(type, { scope, ...payload }) as T;
const add = (id: string, over: object = {}, scope = 'guest'): Promise<unknown> =>
  call(
    'attachment-add',
    { id, name: 'scan.png', type: 'image/png', file: new Blob(['abc']), ...over },
    scope,
  );
const remove = (scope = 'guest', ids = [FILE_A, FILE_B]): Promise<unknown> =>
  call('attachments-delete-unused', { ids }, scope);
const rows = (scope = 'guest'): readonly string[] =>
  listAttachmentsUntil(db, scope, Number.MAX_SAFE_INTEGER).map((a) => a.id);

/** A body holding one node that uses a file. */
const bodyWith = (fileId: string, type = 'attachment'): Uint8Array => {
  const doc = new Y.Doc();
  const node = new Y.XmlElement(type);
  node.setAttribute('fileId', fileId);
  node.setAttribute('name', 'scan.png');
  doc.getXmlFragment(BODY_FIELD).push([node]);
  return Y.encodeStateAsUpdate(doc);
};
const addPage = (id: string, body: Uint8Array, scope = 'guest'): unknown =>
  call(
    'page-mutate',
    { opId: `m-${++n}`, command: { op: 'create', page: makePage({ id }) }, body },
    scope,
  );

beforeEach(async () => {
  nowMs = NOW;
  failWrite = false;
  writes = 0;
  stored = new Map();
  db = await openMigratedContentDb();
  h = createContentHandler(db, { now: () => nowMs }, files);
});

describe('adding files', () => {
  it('stores a file once, however often the request is sent', async () => {
    await add(FILE_A);
    await add(FILE_A);
    expect(writes).toBe(1);
    expect(rows()).toEqual([FILE_A]);
    expect(await stored.get(FILE_A)?.text()).toBe('abc');
  });

  it('refuses ids that are not ours, files that are too large and things that are not files', async () => {
    await expect(add('../x')).rejects.toThrow('invalid');
    await expect(add(FILE_A, { file: 'abc' })).rejects.toThrow('invalid');
    await expect(
      add(FILE_A, { file: new Blob([new Uint8Array(MAX_FILE_BYTES + 1)]) }),
    ).rejects.toThrow('invalid');
    await expect(add(FILE_A, { name: '' })).rejects.toThrow('invalid');
    expect(writes).toBe(0);
  });

  it('records nothing when the bytes were not stored, and works when tried again', async () => {
    failWrite = true;
    await expect(add(FILE_A)).rejects.toThrow('disk full');
    expect(rows()).toEqual([]);
    failWrite = false;
    await add(FILE_A);
    expect(rows()).toEqual([FILE_A]);
  });
});

describe('unused files', () => {
  const later = (): void => {
    nowMs = NOW + UNUSED_AFTER_MS;
  };

  it('offers only files that no page anywhere uses', async () => {
    await add(FILE_A);
    await add(FILE_B);
    addPage('p1', bodyWith(FILE_A));
    later();
    expect(await call('attachments-unused')).toEqual({ ids: [FILE_B], bytes: 3 });
    // A page in another account uses the second one.
    addPage('p2', bodyWith(FILE_B), 'acct');
    expect(await call('attachments-unused')).toEqual({ ids: [], bytes: 0 });
  });

  it('keeps files on trashed pages and in content only a newer version knows', async () => {
    await add(FILE_A);
    await add(FILE_B);
    addPage('p1', bodyWith(FILE_A));
    addPage('p2', bodyWith(FILE_B, 'galleryFromTheFuture'));
    call('page-mutate', { opId: 't', command: { op: 'trash', id: 'p1' } });
    later();
    expect(await remove()).toEqual({ ids: [], bytes: 0 });
    expect([...stored.keys()]).toEqual([FILE_A, FILE_B]);
  });

  it('leaves recent files alone', async () => {
    await add(FILE_A);
    nowMs = NOW + UNUSED_AFTER_MS - 1;
    expect(await remove()).toEqual({ ids: [], bytes: 0 });
    expect(stored.has(FILE_A)).toBe(true);
  });

  it('deletes only what the user agreed to', async () => {
    await add(FILE_A);
    await add(FILE_B);
    later();
    expect(await remove('guest', [FILE_A])).toEqual({ ids: [FILE_A], bytes: 3 });
    expect([...stored.keys()]).toEqual([FILE_B]);
    await expect(remove('guest', ['../x'])).rejects.toThrow('invalid');
  });

  it('checks again before deleting, and deletes only from the scope asked', async () => {
    await add(FILE_A);
    await add(FILE_B, {}, 'acct');
    later();
    expect(await call('attachments-unused')).toEqual({ ids: [FILE_A], bytes: 3 });
    addPage('p1', bodyWith(FILE_A));
    expect(await remove()).toEqual({ ids: [], bytes: 0 });
    expect(await remove('acct')).toEqual({ ids: [FILE_B], bytes: 3 });
    expect([...stored.keys()]).toEqual([FILE_A]);
    expect(rows('acct')).toEqual([]);
  });
});

it('moves files with guest content, and exports the ones pages use', async () => {
  await add(FILE_A);
  await add(FILE_B);
  addPage('p1', bodyWith(FILE_A));
  call('scope-adopt', { opId: 'adopt', from: 'guest', to: 'acct' });
  expect(rows()).toEqual([]);
  expect(rows('acct')).toEqual([FILE_A, FILE_B]);
  // Stored by a tab that had not yet heard of the move.
  const late = '00000000-0000-4000-8000-00000000000c';
  await add(late);
  addPage('p2', bodyWith(late), 'acct');
  const out = call<ContentExport>('content-export', {}, 'acct');
  expect(out.files.map((f) => f.id)).toEqual([FILE_A, late]);
});
