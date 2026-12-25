import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { promised } from '../local/databases.js';
import { type ChatStore, openChatStore } from './chat-store.js';

const KEY = new Uint8Array(32).fill(7);
const NAME = 'dayflow-messenger-x-chat';
const reopen = async (store: ChatStore, key = KEY): Promise<ChatStore> => {
  store.close();
  return openChatStore(NAME, key);
};
async function raw(): Promise<{ readonly names: unknown[]; readonly text: string }> {
  const db = await promised(indexedDB.open(NAME));
  const records = db.transaction('records').objectStore('records');
  const [names, values] = await Promise.all([
    promised(records.getAllKeys()),
    promised(records.getAll()) as Promise<{ iv: Uint8Array; data: ArrayBuffer }[]>,
  ]);
  db.close();
  const bytes = values.flatMap(({ iv, data }) => [iv, new Uint8Array(data)]);
  const text = bytes.map((b) => new TextDecoder('latin1').decode(b)).join('\n');
  return { names, text: `${names.join('\n')}\n${text}` };
}

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));

describe('the chat store', () => {
  it('keeps records, and nothing of them can be read in the database', async () => {
    let store = await openChatStore(NAME, KEY);
    await store.put('draft', '!room-canary:test', 'text canary');
    await store.put('draft', '!room-canary:test', 'text canary 2');
    await store.put('name', '@name-canary:test', 'Maria');
    store = await reopen(store);
    expect(store.get('draft', '!room-canary:test')).toBe('text canary 2');
    expect([...store.all('name')]).toEqual([['@name-canary:test', 'Maria']]);

    const { names, text } = await raw();
    expect(names).toHaveLength(2);
    for (const word of ['canary', 'Maria', 'draft', 'name']) expect(text).not.toContain(word);
    // The same search finds what lies there openly.
    expect(text).toContain(String(names[0]));
  });

  it('cannot be read with another key, and one damaged record leaves the others', async () => {
    let store = await openChatStore(NAME, KEY);
    await store.put('draft', 'a', 'one');
    await store.put('draft', 'b', 'two');
    store.close();
    const db = await promised(indexedDB.open(NAME));
    const records = db.transaction('records', 'readwrite').objectStore('records');
    const [first] = await promised(records.getAllKeys());
    await promised(records.put({ iv: new Uint8Array(12), data: new ArrayBuffer(20) }, first));
    db.close();
    store = await openChatStore(NAME, KEY);
    expect(store.all('draft').size).toBe(1);
    store = await reopen(store, new Uint8Array(32).fill(8));
    expect(store.records()).toEqual([]);
    store.close();
  });

  it('takes over records without replacing any, and can be emptied', async () => {
    const store = await openChatStore(NAME, KEY);
    await store.put('draft', 'a', 'new');
    await store.adopt([
      { kind: 'draft', id: 'a', value: 'old' },
      { kind: 'draft', id: 'b', value: 'old' },
    ]);
    expect([...store.all('draft').values()].sort()).toEqual(['new', 'old']);
    await store.remove('draft', 'a');
    await store.clear();
    expect(store.records()).toEqual([]);
    store.close();
    await expect(store.put('draft', 'a', 'x')).rejects.toMatchObject({
      code: 'local_storage_failed',
    });
  });
});
