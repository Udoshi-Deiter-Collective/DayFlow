import { describe, expect, it } from 'vitest';
import {
  CHANNEL_NAME,
  type ChannelLike,
  electLeader,
  type ForwardedMessage,
  LOCK_NAME,
  type LockRequester,
} from './leader';
import type { EngineSnapshot } from './protocol';

/** Let queued microtasks and channel deliveries settle. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

/**
 * A same-origin Web Locks stand-in: one exclusive lock per name, FIFO waiters, `ifAvailable`
 * grants null when held, and an aborted waiter rejects with AbortError.
 */
const createFakeLocks = () => {
  const held = new Set<string>();
  const queues = new Map<string, (() => void)[]>();
  const requested: string[] = [];

  const grant = <T>(
    name: string,
    cb: (lock: { name: string } | null) => T | Promise<T>,
  ): Promise<T> => {
    held.add(name);
    return Promise.resolve(cb({ name })).finally(() => {
      held.delete(name);
      const next = queues.get(name)?.shift();
      if (next !== undefined) next();
    });
  };

  const locks: LockRequester = {
    request: (<T>(
      name: string,
      options: { ifAvailable?: boolean; signal?: AbortSignal },
      cb: (lock: { name: string } | null) => T | Promise<T>,
    ): Promise<T> => {
      requested.push(name);
      if (!held.has(name)) return grant(name, cb);
      if (options.ifAvailable === true) return Promise.resolve(cb(null));
      return new Promise<T>((resolve, reject) => {
        const waiter = (): void => {
          grant(name, cb).then(resolve, reject);
        };
        const queue = queues.get(name) ?? [];
        queue.push(waiter);
        queues.set(name, queue);
        options.signal?.addEventListener('abort', () => {
          const q = queues.get(name) ?? [];
          const at = q.indexOf(waiter);
          if (at >= 0) q.splice(at, 1);
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    }) as LockRequester['request'],
  };
  return { locks, held, requested };
};

interface FakeChannel extends ChannelLike {
  closed: boolean;
}

/** BroadcastChannel stand-in: delivers a structured clone to every OTHER open channel of a name. */
const createChannelHub = () => {
  const channels = new Map<string, FakeChannel[]>();
  const factory = (name: string): FakeChannel => {
    const list = channels.get(name) ?? [];
    const ch: FakeChannel = {
      closed: false,
      onmessage: null,
      postMessage: (msg: unknown) => {
        if (ch.closed) throw new Error('posted on a closed channel');
        const data = structuredClone(msg);
        for (const other of list) {
          if (other === ch || other.closed) continue;
          queueMicrotask(() => other.onmessage?.({ data } as MessageEvent));
        }
      },
      close: () => {
        ch.closed = true;
      },
    };
    list.push(ch);
    channels.set(name, list);
    return ch;
  };
  return { factory, channels };
};

const SNAP: EngineSnapshot = {
  version: 3,
  computedAt: 1_000,
  reason: 'tick',
  order: ['world', 'local'],
  heroId: 'world',
  tiers: { world: 'hero', local: 'primary' },
  shelvedIds: [],
  byBreakpoint: [
    {
      cols: 12,
      placements: [{ widgetId: 'world', tier: 'hero', col: 0, row: 0, colSpan: 6, rowSpan: 4 }],
    },
  ],
  decompositions: {},
  evidence: {},
  movedIds: [],
  pendingReflow: false,
  coldStartDay: 0,
};

describe('electLeader', () => {
  it('uses the dayflow-store lock and the dayflow-engine channel', async () => {
    const { locks, requested } = createFakeLocks();
    const hub = createChannelHub();
    const a = await electLeader({ locks, channelFactory: hub.factory });
    expect(requested[0]).toBe(LOCK_NAME);
    expect(LOCK_NAME).toBe('dayflow-store');
    expect(hub.channels.has(CHANNEL_NAME)).toBe(true);
    expect(CHANNEL_NAME).toBe('dayflow-engine');
    a.release();
  });

  it('makes the first tab leader and the second follower until the leader releases', async () => {
    const { locks, held } = createFakeLocks();
    const hub = createChannelHub();
    const a = await electLeader({ locks, channelFactory: hub.factory });
    const b = await electLeader({ locks, channelFactory: hub.factory });
    expect(a.role()).toBe('leader');
    expect(a.degraded).toBe(false);
    expect(b.role()).toBe('follower');

    let promoted = 0;
    b.onPromote(() => {
      promoted += 1;
    });
    await flush();
    expect(promoted).toBe(0);

    a.release();
    await flush();
    expect(b.role()).toBe('leader');
    expect(promoted).toBe(1);
    expect(held.has(LOCK_NAME)).toBe(true);
    b.release();
    await flush();
    expect(held.has(LOCK_NAME)).toBe(false);
  });

  it('degrades to leader when Web Locks are unavailable', async () => {
    const hub = createChannelHub();
    const a = await electLeader({ channelFactory: hub.factory });
    expect(a.role()).toBe('leader');
    expect(a.degraded).toBe(true);
    a.release();
  });

  it('broadcasts leader snapshots to followers and forwards follower messages to the leader', async () => {
    const { locks } = createFakeLocks();
    const hub = createChannelHub();
    const leader = await electLeader({ locks, channelFactory: hub.factory });
    const follower = await electLeader({ locks, channelFactory: hub.factory });

    const got: { snapshot: EngineSnapshot; boardKey: string }[] = [];
    follower.onSnapshot((snapshot, boardKey) => got.push({ snapshot, boardKey }));
    const forwarded: ForwardedMessage[] = [];
    leader.onForward((m) => forwarded.push(m));

    leader.publish(SNAP, 'all');
    follower.forward({ type: 'intent', ids: ['world'] });
    follower.forward({ type: 'interaction', widgetId: 'world', kind: 'dwell', dwellMs: 1200 });
    await flush();

    expect(got).toEqual([{ snapshot: SNAP, boardKey: 'all' }]);
    expect(forwarded).toEqual([
      { type: 'intent', ids: ['world'] },
      { type: 'interaction', widgetId: 'world', kind: 'dwell', dwellMs: 1200 },
    ]);
    leader.release();
    follower.release();
  });

  it('sends a late follower the last snapshot of every board', async () => {
    const { locks } = createFakeLocks();
    const hub = createChannelHub();
    const leader = await electLeader({ locks, channelFactory: hub.factory });
    leader.publish(SNAP, 'all');
    leader.publish({ ...SNAP, version: 4 }, 'work');
    await flush();

    const follower = await electLeader({ locks, channelFactory: hub.factory });
    const got: [number, string][] = [];
    follower.onSnapshot((s, boardKey) => got.push([s.version, boardKey]));
    await flush();
    // Subscribing posts a hello; the leader replays its latest snapshot per board.
    expect(got).toEqual([
      [3, 'all'],
      [4, 'work'],
    ]);
    leader.release();
    follower.release();
  });

  it('ignores malformed or unknown channel messages (T-05-12-01)', async () => {
    const { locks } = createFakeLocks();
    const hub = createChannelHub();
    const leader = await electLeader({ locks, channelFactory: hub.factory });
    const follower = await electLeader({ locks, channelFactory: hub.factory });
    const rogue = hub.factory(CHANNEL_NAME);

    const forwarded: unknown[] = [];
    leader.onForward((m) => forwarded.push(m));
    const snaps: unknown[] = [];
    follower.onSnapshot((s) => snaps.push(s));

    const bad: unknown[] = [
      null,
      'intent',
      { kind: 'forward', message: { type: 'nope' } },
      { kind: 'forward', message: { type: 'intent', ids: [1, 2] } },
      { kind: 'forward', message: { type: 'intent', ids: 'world' } },
      { kind: 'forward', message: { type: 'interaction', widgetId: 'w', kind: 'teleport' } },
      { kind: 'forward', message: { type: 'locale', locale: { latitude: 'x', longitude: 0 } } },
      { kind: 'forward', message: { type: 'profile', profile: { schemaVersion: 2 } } },
      {
        kind: 'forward',
        message: { type: 'restore', boardKey: 'all', order: ['a'], tiers: { a: 'giant' } },
      },
      { kind: 'forward', message: { type: 'restore', order: ['a'], tiers: { a: 'hero' } } },
      { kind: 'forward', message: { type: 'candidates', candidates: [{ id: 1 }], boardKey: 'b' } },
      {
        kind: 'forward',
        message: {
          type: 'candidates',
          boardKey: 'b',
          candidates: [
            {
              id: 'hub-x',
              pinned: false,
              muted: false,
              shelved: false,
              hasDeepLink: false,
              horizon: 'soon',
            },
          ],
        },
      },
      { kind: 'snapshot', boardKey: 'all', snapshot: { version: 'x' } },
      { kind: 'snapshot', boardKey: 7, snapshot: SNAP },
      { kind: 'snapshot', boardKey: 'all', snapshot: { ...SNAP, tiers: { world: 'giant' } } },
      { kind: 'snapshot', boardKey: 'all', snapshot: { ...SNAP, order: [1] } },
    ];
    for (const msg of bad) rogue.postMessage(msg);
    await flush();
    expect(forwarded).toEqual([]);
    expect(snaps).toEqual([]);

    rogue.postMessage({ kind: 'forward', message: { type: 'intent', ids: ['world'] } });
    rogue.postMessage({ kind: 'snapshot', boardKey: 'all', snapshot: SNAP });
    await flush();
    expect(forwarded).toEqual([{ type: 'intent', ids: ['world'] }]);
    expect(snaps).toHaveLength(1);
    leader.release();
    follower.release();
  });

  it('forwards well-formed ledger and mute writes and drops malformed ones (05-14)', async () => {
    const { locks } = createFakeLocks();
    const hub = createChannelHub();
    const leader = await electLeader({ locks, channelFactory: hub.factory });
    const follower = await electLeader({ locks, channelFactory: hub.factory });
    const rogue = hub.factory(CHANNEL_NAME);
    const forwarded: ForwardedMessage[] = [];
    leader.onForward((m) => forwarded.push(m));

    const entry = {
      id: 'l-1',
      createdAt: '2026-06-15T12:00:00.000Z',
      actor: 'user' as const,
      reason: 'Undid: Pinned World news',
      widgetId: 'world',
      op: 'revert' as const,
      before: { pinned: true },
      after: { pinned: false },
      scope: 'guest',
      revertedByEntryId: 'l-0',
    };
    const mute = {
      topic: 'social',
      scope: 'guest',
      createdAt: '2026-06-15T12:00:00.000Z',
      expiresAt: null,
    };
    for (const message of [
      { type: 'board-action', entry: { ...entry, actor: 'robot' } },
      { type: 'board-action', entry: { ...entry, id: 7 } },
      { type: 'board-action', entry: { ...entry, revertedByEntryId: 3 } },
      { type: 'board-action', entry: 'pin' },
      { type: 'mute', mute: { ...mute, expiresAt: 5 } },
      { type: 'mute', mute: { ...mute, topic: null } },
    ]) {
      rogue.postMessage({ kind: 'forward', message });
    }
    await flush();
    expect(forwarded).toEqual([]);

    follower.forward({ type: 'board-action', entry });
    follower.forward({ type: 'mute', mute });
    await flush();
    expect(forwarded).toEqual([
      { type: 'board-action', entry },
      { type: 'mute', mute },
    ]);
    leader.release();
    follower.release();
  });

  it('forwards well-formed tuning writes and drops malformed ones (05-23)', async () => {
    const { locks } = createFakeLocks();
    const hub = createChannelHub();
    const leader = await electLeader({ locks, channelFactory: hub.factory });
    const follower = await electLeader({ locks, channelFactory: hub.factory });
    const rogue = hub.factory(CHANNEL_NAME);
    const forwarded: ForwardedMessage[] = [];
    leader.onForward((m) => forwarded.push(m));

    const entry = {
      id: 't-1',
      createdAt: '2026-06-15T12:00:00.000Z',
      actor: 'user' as const,
      reason: 'Keep my layout still',
      diffs: [{ path: 'attention.sensory', before: 'standard', after: 'still' }],
    };
    const profile = {
      schemaVersion: 1,
      profileId: 'p',
      salienceOffsets: { wD: 0 },
      intake: { halfLifeHours: 72, intentionalGate: { gatedSourceIds: [] } },
      attention: { sensory: 'still', horizonLens: 'baseline_30d' },
    };
    for (const message of [
      { type: 'tuning-ledger', entry: { ...entry, id: 7 } },
      { type: 'tuning-ledger', entry: { ...entry, diffs: 'x' } },
      { type: 'tuning-ledger', entry: { ...entry, revertedByEntryId: 3 } },
      { type: 'tuning-ledger', entry: null },
      { type: 'tuning-profile', profile: { ...profile, schemaVersion: 2 } },
    ]) {
      rogue.postMessage({ kind: 'forward', message });
    }
    await flush();
    expect(forwarded).toEqual([]);

    follower.forward({ type: 'tuning-ledger', entry });
    follower.forward({ type: 'tuning-profile', profile } as unknown as ForwardedMessage);
    await flush();
    expect(forwarded).toEqual([
      { type: 'tuning-ledger', entry },
      { type: 'tuning-profile', profile },
    ]);
    leader.release();
    follower.release();
  });

  it('release() frees the lock and closes the channel; a released follower never promotes', async () => {
    const { locks, held } = createFakeLocks();
    const hub = createChannelHub();
    const a = await electLeader({ locks, channelFactory: hub.factory });
    const b = await electLeader({ locks, channelFactory: hub.factory });
    let promoted = false;
    b.onPromote(() => {
      promoted = true;
    });
    b.release();
    a.release();
    await flush();
    expect(promoted).toBe(false);
    expect(b.role()).toBe('follower');
    expect(held.has(LOCK_NAME)).toBe(false);
    const channels = hub.channels.get(CHANNEL_NAME) ?? [];
    expect(channels.every((c) => c.closed)).toBe(true);

    const c = await electLeader({ locks, channelFactory: hub.factory });
    expect(c.role()).toBe('leader');
    c.release();
  });

  it('rejects when the lock manager itself fails', async () => {
    const hub = createChannelHub();
    const locks: LockRequester = {
      request: (() => Promise.reject(new Error('SecurityError'))) as LockRequester['request'],
    };
    await expect(electLeader({ locks, channelFactory: hub.factory })).rejects.toThrow(
      'SecurityError',
    );
    expect((hub.channels.get(CHANNEL_NAME) ?? []).every((c) => c.closed)).toBe(true);
  });
});
