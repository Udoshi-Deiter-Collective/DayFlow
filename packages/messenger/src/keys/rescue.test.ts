import type { IMegolmSessionData } from 'matrix-js-sdk/lib/@types/crypto.js';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { describe, expect, it, vi } from 'vitest';
import type { BackupState } from '../contract.js';
import { createObservable } from '../observable.js';
import { createRescue, missingFrom } from './rescue.js';

const key = (id: string, index: number): IMegolmSessionData => {
  const bytes = new Uint8Array(165);
  new DataView(bytes.buffer).setUint32(1, index);
  const session = {
    room_id: '!r',
    session_id: id,
    session_key: Buffer.from(bytes).toString('base64'),
  };
  return session as IMegolmSessionData;
};
const device = (id: string) => ({ userId: '@ann:test', deviceId: id, prefix: `p-${id}` });

function setup(stores: Record<string, readonly IMegolmSessionData[] | null>, canImport = true) {
  let held: readonly IMegolmSessionData[] = [key('own', 0)];
  let here = Object.keys(stores);
  const state = createObservable<BackupState>('complete');
  const stop = new AbortController();
  const rescue = createRescue({
    crypto: {
      exportRoomKeys: async () => held,
      importRoomKeys: async (keys: IMegolmSessionData[]) => {
        if (canImport) held = [...held, ...keys];
      },
    } as unknown as CryptoApi,
    backup: { state, refresh: async () => undefined, whileAdding: (_sessions, add) => add() },
    stopped: stop.signal,
    kept: async () => here.map(device),
    readStore: async ({ deviceId }) => stores[deviceId] ?? Promise.reject(new Error('damaged')),
    deleteStore: async (id) => {
      here = here.filter((other) => other !== id);
    },
  });
  return { rescue, state, stop, left: () => here, held: () => held };
}

describe('the rescue', () => {
  it('compares by session and first index', () => {
    const held = [key('a', 0), key('b', 5)];
    const wanted = [key('a', 3), key('b', 2), key('c', 0)];
    expect(missingFrom(held, wanted).map((k) => k.session_id)).toEqual(['b', 'c']);
  });

  it('has nothing to do without a kept store', async () => {
    const { rescue } = setup({});
    expect(await rescue.run()).toBe('nothing_to_do');
    expect(rescue.hasKeptStore.getSnapshot()).toBe(false);
  });

  it('brings over several stores, and deletes them only when asked', async () => {
    const { rescue, left, held } = setup({ one: [key('a', 0)], two: [key('b', 0)] });
    await rescue.settle();
    expect(left()).toEqual(['one', 'two']);
    expect(await rescue.run()).toBe('saved');
    expect(held().map((k) => k.session_id)).toEqual(['own', 'a', 'b']);
    expect(left()).toEqual(['one', 'two']);
    expect(rescue.hasKeptStore.getSnapshot()).toBe(true);
    await rescue.settle();
    expect(left()).toEqual([]);
    expect(rescue.hasKeptStore.getSnapshot()).toBe(false);
  });

  it('reports a damaged store and keys that did not arrive', async () => {
    const damaged = setup({ one: null, two: [key('b', 0)] });
    expect(await damaged.rescue.run()).toBe('some_lost');
    expect(damaged.held()).toHaveLength(2);
    expect(damaged.left()).toEqual(['one', 'two']);
    expect(await setup({ one: [key('a', 0)] }, false).rescue.run()).toBe('some_lost');
  });

  it('says nothing before the backup is complete, and may be repeated', async () => {
    vi.useFakeTimers();
    try {
      const { rescue, state, left } = setup({ one: [key('a', 0)] });
      state.set('paused');
      const first = expect(rescue.run()).rejects.toThrow('no_answer');
      await vi.advanceTimersByTimeAsync(31_000);
      await first;
      await rescue.settle();
      expect(left()).toEqual(['one']);

      state.set('running');
      const second = rescue.run();
      await vi.advanceTimersByTimeAsync(120_000);
      state.set('complete');
      expect(await second).toBe('saved');
    } finally {
      vi.useRealTimers();
    }
  });
});
