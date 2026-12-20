// engine-client never hangs (05-10 Task 2 / T-05-10-01): a crashed, unreadable or silent engine
// worker rejects every pending request and flips status to 'failed' so the board port can fall
// back to the stub. Node suite: the Worker is a hand-rolled stub and timers are injected.

import type { TuningProfile } from '@dayflow/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createEngineClient,
  ENGINE_REQUEST_TIMEOUT_MS,
  type EngineClientStatus,
} from './engine-client.js';
import type {
  EngineRequest,
  EngineResponse,
  EngineSnapshot,
  EngineTickRequest,
} from './protocol.js';

interface WorkerStub {
  onmessage: ((event: MessageEvent<EngineResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(message: EngineRequest): void;
  terminate(): void;
}

const makeWorker = (): { stub: WorkerStub; posted: EngineRequest[]; terminated: () => number } => {
  const posted: EngineRequest[] = [];
  let terminated = 0;
  const stub: WorkerStub = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message) {
      posted.push(message);
    },
    terminate() {
      terminated += 1;
    },
  };
  return { stub, posted, terminated: () => terminated };
};

/** A manual timer queue: `fire()` runs every live timer whose delay has elapsed. */
const makeTimers = () => {
  let now = 0;
  let nextHandle = 1;
  const live = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimer: (fn: () => void, ms: number): unknown => {
      const h = nextHandle++;
      live.set(h, { at: now + ms, fn });
      return h;
    },
    clearTimer: (h: unknown): void => {
      live.delete(h as number);
    },
    advance: (ms: number): void => {
      now += ms;
      for (const [h, t] of [...live]) {
        if (t.at <= now) {
          live.delete(h);
          t.fn();
        }
      }
    },
    liveCount: (): number => live.size,
  };
};

const reply = (stub: WorkerStub, data: EngineResponse): void => {
  stub.onmessage?.({ data } as MessageEvent<EngineResponse>);
};

const PROFILE = { profileId: 'p' } as unknown as TuningProfile;

const TICK: EngineTickRequest = {
  boardKey: 'all',
  now: 1,
  day: 0,
  tickIntervalMs: 60_000,
  focusLocked: false,
  watches: [],
};

const SNAPSHOT = { version: 1, order: ['a'], heroId: 'a' } as unknown as EngineSnapshot;

const setup = () => {
  const { stub, posted, terminated } = makeWorker();
  const timers = makeTimers();
  const client = createEngineClient({
    worker: stub as unknown as Worker,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  const statuses: EngineClientStatus[] = [];
  client.onStatus((s) => statuses.push(s));
  return { stub, posted, terminated, timers, client, statuses };
};

describe('createEngineClient', () => {
  it('init resolves on ok and flips status starting → live', async () => {
    const { stub, posted, client, statuses } = setup();
    expect(client.status()).toBe('starting');
    const p = client.init(7, PROFILE);
    expect(posted[0]).toEqual({ id: 1, type: 'init', seed: 7, profile: PROFILE });
    reply(stub, { id: 1, ok: true });
    await expect(p).resolves.toBeUndefined();
    expect(client.status()).toBe('live');
    expect(statuses).toEqual(['live']);
  });

  it('tick posts {type: tick} and resolves with the worker snapshot', async () => {
    const { stub, posted, client, timers } = setup();
    const p = client.tick(TICK);
    expect(posted[0]).toEqual({ id: 1, type: 'tick', req: TICK });
    reply(stub, { id: 1, snapshot: SNAPSHOT });
    await expect(p).resolves.toEqual(SNAPSHOT);
    expect(timers.liveCount()).toBe(0); // the response cleared its timeout
  });

  it('posts every request type with its payload', async () => {
    const { stub, posted, client } = setup();
    const ps = [
      client.intent(['a']),
      client.setProfile(PROFILE),
      client.setRecipes([]),
      client.restore('all', ['a'], { a: 'hero' }),
    ];
    expect(posted.map((m) => m.type)).toEqual(['intent', 'profile', 'recipes', 'restore']);
    expect(posted[3]).toEqual({
      id: 4,
      type: 'restore',
      boardKey: 'all',
      order: ['a'],
      tiers: { a: 'hero' },
    });
    for (const m of posted) reply(stub, { id: m.id, ok: true });
    await expect(Promise.all(ps)).resolves.toEqual([undefined, undefined, undefined, undefined]);
  });

  it('a correlated error reply rejects only that request', async () => {
    const { stub, client } = setup();
    const bad = client.tick(TICK);
    const good = client.intent(['a']);
    reply(stub, { id: 1, error: 'engine not initialised' });
    reply(stub, { id: 2, ok: true });
    await expect(bad).rejects.toThrowError('engine not initialised');
    await expect(good).resolves.toBeUndefined();
    expect(client.status()).toBe('starting');
  });

  it('a failed init marks the client failed', async () => {
    const { stub, client } = setup();
    const p = client.init(1, PROFILE);
    reply(stub, { id: 1, error: 'boom' });
    await expect(p).rejects.toThrowError('boom');
    expect(client.status()).toBe('failed');
  });

  it('a tick reply without a snapshot rejects instead of resolving undefined', async () => {
    const { stub, client } = setup();
    const p = client.tick(TICK);
    reply(stub, { id: 1, ok: true });
    await expect(p).rejects.toThrowError('no snapshot');
  });

  it('ignores replies for unknown ids', () => {
    const { stub, client } = setup();
    expect(() => reply(stub, { id: 99, ok: true })).not.toThrow();
    expect(client.status()).toBe('starting');
  });

  it('onerror rejects every pending request and marks the client failed', async () => {
    const { stub, client, statuses, terminated } = setup();
    const p1 = client.tick(TICK);
    const p2 = client.intent(['a']);
    stub.onerror?.({ message: 'worker exploded' } as ErrorEvent);
    await expect(p1).rejects.toThrowError('worker exploded');
    await expect(p2).rejects.toThrowError('worker exploded');
    expect(client.status()).toBe('failed');
    expect(statuses).toEqual(['failed']);
    expect(terminated()).toBe(1);
  });

  it('onerror with an empty message still rejects with a plain reason', async () => {
    const { stub, client } = setup();
    const p = client.tick(TICK);
    stub.onerror?.({ message: '' } as ErrorEvent);
    await expect(p).rejects.toThrowError('engine worker crashed');
  });

  it('onmessageerror rejects pending requests (structured-clone failure)', async () => {
    const { stub, client } = setup();
    const p = client.tick(TICK);
    stub.onmessageerror?.({} as MessageEvent);
    await expect(p).rejects.toThrowError('could not be read');
    expect(client.status()).toBe('failed');
  });

  it(`a request unanswered for ${ENGINE_REQUEST_TIMEOUT_MS} ms times out and fails the client`, async () => {
    const { client, timers, terminated } = setup();
    expect(ENGINE_REQUEST_TIMEOUT_MS).toBe(5000);
    const p1 = client.tick(TICK);
    const p2 = client.intent(['a']);
    timers.advance(ENGINE_REQUEST_TIMEOUT_MS - 1);
    expect(client.status()).toBe('starting');
    timers.advance(1);
    await expect(p1).rejects.toThrowError('engine worker timed out');
    await expect(p2).rejects.toThrowError('engine worker timed out');
    expect(client.status()).toBe('failed');
    expect(terminated()).toBe(1);
    expect(timers.liveCount()).toBe(0);
  });

  it('after failed, further calls reject immediately without posting', async () => {
    const { stub, posted, client } = setup();
    stub.onerror?.({ message: 'dead' } as ErrorEvent);
    const before = posted.length;
    await expect(client.tick(TICK)).rejects.toThrowError('engine worker failed');
    await expect(client.init(1, PROFILE)).rejects.toThrowError('engine worker failed');
    expect(posted.length).toBe(before);
  });

  it('a late reply after a timeout is ignored', async () => {
    const { stub, client, timers } = setup();
    const p = client.tick(TICK);
    timers.advance(ENGINE_REQUEST_TIMEOUT_MS);
    await expect(p).rejects.toThrowError('timed out');
    expect(() => reply(stub, { id: 1, snapshot: SNAPSHOT })).not.toThrow();
    expect(client.status()).toBe('failed');
  });

  it('dispose terminates the worker, rejects pending and blocks new calls', async () => {
    const { stub, posted, client, terminated, timers, statuses } = setup();
    const p = client.tick(TICK);
    client.dispose();
    await expect(p).rejects.toThrowError('engine client disposed');
    expect(terminated()).toBe(1);
    expect(timers.liveCount()).toBe(0);
    await expect(client.intent(['a'])).rejects.toThrowError('engine client disposed');
    expect(posted).toHaveLength(1);
    // Disposal is not a failure the UI must react to; listeners are detached.
    expect(statuses).toEqual([]);
    expect(stub.onmessage).toBeNull();
    client.dispose(); // idempotent
    expect(terminated()).toBe(1);
  });

  it('onStatus returns an unsubscribe', () => {
    const { stub, client } = setup();
    const seen: EngineClientStatus[] = [];
    const off = client.onStatus((s) => seen.push(s));
    off();
    stub.onerror?.({ message: 'x' } as ErrorEvent);
    expect(seen).toEqual([]);
  });
});

describe('engine-worker message shell (T-05-10-02)', () => {
  const g = globalThis as { self?: unknown };
  const previousSelf = g.self;
  afterEach(() => {
    g.self = previousSelf;
  });
  const ZERO = { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 };
  const REAL_PROFILE = {
    schemaVersion: 1,
    profileId: 'p',
    disclosureLevel: 'L1',
    activePreset: 'orient',
    salienceOffsets: ZERO,
    intake: {
      halfLifeHours: 72,
      diversityFloorPct: 20,
      indieBias: 50,
      dropCap: 5,
      calmHeadlines: false,
      scrollFriction: 'finite',
      intentionalGate: { enabled: false, gatedSourceIds: [], releaseCondition: 'manual_release' },
    },
    attention: {
      density: 'comfortable',
      bandwidth: 'orient_30s',
      horizonLens: 'baseline_30d',
      sensory: 'standard',
      interruptPreset: 'important',
      refreshMultiplier: 1,
      attentionBudgetMin: null,
      privacyCurtainActive: false,
      essentialOnlyActive: false,
      rapidKeyboardTriage: false,
    },
    chronotype: 'midday',
    schedule: [],
    aiAutonomy: 'off',
    lockedKnobs: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
  } as const satisfies TuningProfile;

  /** Load the worker module against a stubbed `self` and return a request → reply function. */
  const loadWorker = async (): Promise<(msg: unknown) => EngineResponse> => {
    const replies: EngineResponse[] = [];
    const fakeSelf: {
      onmessage: ((e: MessageEvent<unknown>) => void) | null;
      postMessage: (r: EngineResponse) => void;
    } = { onmessage: null, postMessage: (r) => replies.push(r) };
    // `self` is read when a message is handled, so it stays stubbed until afterEach.
    (globalThis as { self?: unknown }).self = fakeSelf;
    vi.resetModules();
    await import('./engine-worker.js');
    return (msg) => {
      fakeSelf.onmessage?.({ data: msg } as MessageEvent<unknown>);
      return replies.at(-1) as EngineResponse;
    };
  };

  it('rejects requests before init, then serves init/tick/intent/profile/recipes/restore', async () => {
    const send = await loadWorker();
    expect(send({ id: 1, type: 'tick', req: TICK })).toEqual({
      id: 1,
      error: 'engine not initialised',
    });
    expect(send({ id: 2, type: 'init', seed: 3, profile: REAL_PROFILE })).toEqual({
      id: 2,
      ok: true,
    });
    const watches = [
      {
        widgetId: 'a',
        kind: 'sample',
        desk: null,
        hourlyCounts: [],
        lastNewIngestedAt: null,
        hasDeepLink: false,
        actionable: false,
        horizon: 0.5,
        affinity: 0.5,
        pinned: false,
        muted: false,
        shelved: false,
        faucetClosed: false,
      },
    ];
    const tick = send({ id: 3, type: 'tick', req: { ...TICK, watches } });
    expect(tick.id).toBe(3);
    expect(tick.snapshot?.order).toEqual(['a']);
    expect(tick.snapshot?.heroId).toBe('a');
    for (const [i, m] of [
      { type: 'intent', widgetIds: ['a'] },
      { type: 'profile', profile: REAL_PROFILE },
      { type: 'recipes', recipes: [] },
      { type: 'restore', boardKey: 'all', order: ['a'], tiers: { a: 'hero' } },
    ].entries()) {
      expect(send({ id: 10 + i, ...m })).toEqual({ id: 10 + i, ok: true });
    }
  });

  it('answers unknown types and core throws with an error reply, never an unhandled throw', async () => {
    const send = await loadWorker();
    send({ id: 1, type: 'init', seed: 1, profile: REAL_PROFILE });
    expect(send({ id: 2, type: 'explode' })).toEqual({
      id: 2,
      error: 'unknown engine request: explode',
    });
    const broken = send({ id: 3, type: 'tick', req: { ...TICK, watches: null } });
    expect(broken.id).toBe(3);
    expect(typeof broken.error).toBe('string');
  });
});
