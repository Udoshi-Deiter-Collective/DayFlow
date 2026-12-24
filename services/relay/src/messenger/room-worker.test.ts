import type { FastifyBaseLogger } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatrixClient, MatrixFailure, MatrixResult } from './matrix-client.js';
import { createMemoryDriver } from './memory-safety-driver.js';
import { createRoomWorker, type RoomWorker } from './room-worker.js';
import type { SafetyStore } from './safety-store.js';
import { type Actors, createActors } from './safety-store-actors.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const done: MatrixResult<null> = { ok: true, value: null };
const failure = (over: Partial<MatrixFailure> = {}): MatrixFailure => ({
  ok: false,
  reason: 'unavailable',
  status: null,
  errcode: null,
  retryAfterMs: null,
  ...over,
});
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('room worker', () => {
  let actors: Actors;
  let store: SafetyStore;
  let withSession: ReturnType<typeof vi.fn<MatrixClient['withSession']>>;
  let log: { readonly warn: ReturnType<typeof vi.fn>; readonly error: ReturnType<typeof vi.fn> };
  let worker: RoomWorker;

  const build = (over: Partial<SafetyStore> = {}): RoomWorker =>
    createRoomWorker({
      store: { ...store, ...over },
      matrix: { withSession },
      serverName: 'matrix.example.test',
      log: log as unknown as FastifyBaseLogger,
    });
  interface Someone {
    readonly account: string;
    readonly localpart: string;
  }
  const newPerson = async (): Promise<Someone> => {
    const account = await actors.person();
    return { account, localpart: await actors.nameOf(account) };
  };
  const block = (by: Someone, whom: Someone): Promise<void> =>
    store.block(by.account, { localpart: whom.localpart });
  /** One person blocks `count` others. */
  const queue = async (count: number): Promise<Someone> => {
    const actor = await newPerson();
    for (let i = 0; i < count; i += 1) await block(actor, await newPerson());
    return actor;
  };
  const workedAs = (): readonly string[] => withSession.mock.calls.map(([d]) => d.localpart);
  /** Jobs left in the queue, due or not. Moves the clock, so call it last. */
  const remaining = async (): Promise<number> => {
    vi.setSystemTime(Date.now() + HOUR);
    return (await store.claimRoomJobs(1000, 1)).length;
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    actors = createActors(await createMemoryDriver());
    store = actors.store;
    withSession = vi.fn<MatrixClient['withSession']>(async () => done);
    log = { warn: vi.fn(), error: vi.fn() };
    worker = build();
  });
  afterEach(async () => {
    vi.useRealTimers();
    await worker.stop();
  });

  it('works as the person who acted, on the device of the job, in batches of ten', async () => {
    const actor = await queue(25);
    const claimRoomJobs = vi.spyOn(store, 'claimRoomJobs');
    worker = build();
    await worker.drainOnce();
    expect(workedAs()).toEqual(Array(25).fill(actor.localpart));
    expect(new Set(withSession.mock.calls.map(([d]) => d.matrixDeviceId)).size).toBe(25);
    expect(claimRoomJobs).toHaveBeenCalledWith(10, MINUTE);
    expect(log.warn).not.toHaveBeenCalled();
    expect(await remaining()).toBe(0);
  });

  it('does the jobs of one person in turn, and those of others at the same time', async () => {
    const [ann, ben] = [await queue(3), await queue(3)];
    const active = new Map<string, number>();
    let most = 0;
    withSession.mockImplementation(async ({ localpart }) => {
      const mine = (active.get(localpart) ?? 0) + 1;
      expect(mine).toBe(1);
      active.set(localpart, mine);
      most = Math.max(most, (active.get(ann.localpart) ?? 0) + (active.get(ben.localpart) ?? 0));
      await sleep(SECOND);
      active.set(localpart, 0);
      return done;
    });
    const drain = worker.drainOnce();
    await vi.advanceTimersByTimeAsync(3 * SECOND);
    await drain;
    expect(withSession).toHaveBeenCalledTimes(6);
    expect(most).toBe(2);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('keeps the turns of one person when a new job arrives during a drain', async () => {
    const ann = await queue(1);
    let active = 0;
    let most = 0;
    withSession.mockImplementation(async () => {
      active += 1;
      most = Math.max(most, active);
      await sleep(SECOND);
      active -= 1;
      return done;
    });
    worker.kick();
    await vi.advanceTimersByTimeAsync(500);
    await block(ann, await newPerson());
    worker.kick();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(withSession).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
  });

  it('goes on with the other jobs of a person when one fails', async () => {
    await queue(3);
    withSession.mockResolvedValueOnce(failure({ status: 500 }));
    await worker.drainOnce();
    expect(withSession).toHaveBeenCalledTimes(3);
    expect(await remaining()).toBe(1);
  });

  it.each([
    ['the backoff', null, SECOND],
    ['retry_after_ms', 7000, 7 * SECOND],
  ])('retries a failed job after %s', async (_name, retryAfterMs, delay) => {
    await queue(1);
    withSession.mockResolvedValueOnce(
      failure({ reason: 'rate_limited', status: 429, errcode: 'M_LIMIT_EXCEEDED', retryAfterMs }),
    );
    await worker.drainOnce();
    await vi.advanceTimersByTimeAsync(delay - 1);
    await worker.drainOnce();
    expect(withSession).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await worker.drainOnce();
    expect(withSession).toHaveBeenCalledTimes(2);
    const [first, second] = withSession.mock.calls;
    expect(second?.[0]).toEqual(first?.[0]); // the same device, so nothing is left behind
    expect(await remaining()).toBe(0);
  });

  it('never gives up, and is done within 60 seconds after an hour of outage', async () => {
    await queue(2);
    withSession.mockImplementation(async () => {
      await sleep(5 * SECOND); // the login times out
      return failure();
    });
    worker.start();
    await vi.advanceTimersByTimeAsync(HOUR);
    // At least one attempt per job in 45 seconds: 30 of backoff, 5 until the poll, 10 of work.
    expect(withSession.mock.calls.length).toBeGreaterThan((2 * 3600) / 45);
    withSession.mockReset();
    withSession.mockResolvedValue(done);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(withSession).toHaveBeenCalledTimes(2);
    expect(await remaining()).toBe(0);
  });

  it('does a job again that was queued again while it ran', async () => {
    const [ann, ben] = [await newPerson(), await newPerson()];
    await block(ann, ben);
    withSession.mockImplementationOnce(async () => {
      const [found] = await store.listBlocks(ann.account);
      await store.unblock(ann.account, found?.id ?? '');
      return done;
    });
    await worker.drainOnce();
    expect(withSession).toHaveBeenCalledTimes(2);
    expect(await remaining()).toBe(0);
  });

  it('takes over the job of a relay that crashed, on the same device', async () => {
    await queue(1);
    const [crashed] = await store.claimRoomJobs(1, MINUTE);
    worker.start();
    await vi.advanceTimersByTimeAsync(55 * SECOND);
    expect(withSession).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10 * SECOND);
    expect(withSession.mock.calls.map(([d]) => d.matrixDeviceId)).toEqual([
      crashed?.matrixDeviceId,
    ]);
  });

  it('polls every 5 seconds once started, and stop waits for the running batch', async () => {
    await queue(12);
    withSession.mockImplementation(async () => {
      await sleep(SECOND);
      return done;
    });
    worker.start();
    await vi.advanceTimersByTimeAsync(5 * SECOND - 1);
    expect(withSession).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(withSession).toHaveBeenCalledTimes(1);
    let isStopped = false;
    const stopping = worker.stop().then(() => {
      isStopped = true;
    });
    await vi.advanceTimersByTimeAsync(10 * SECOND - 1);
    expect(isStopped).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await stopping;
    expect(vi.getTimerCount()).toBe(0);
    worker.kick();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(withSession).toHaveBeenCalledTimes(10);
    expect(await remaining()).toBe(2);
  });

  it.each(['claimRoomJobs', 'completeRoomJob', 'rescheduleRoomJob'] as const)(
    'survives a store whose %s throws',
    async (method) => {
      await queue(1);
      if (method === 'rescheduleRoomJob') withSession.mockResolvedValueOnce(failure());
      const original = store[method] as (...args: unknown[]) => Promise<never>;
      const broken = vi
        .fn((...args: unknown[]) => original(...args))
        .mockRejectedValueOnce(new Error('secret detail'));
      worker = build({ [method]: broken });
      worker.start();
      await vi.advanceTimersByTimeAsync(2 * MINUTE);
      expect(log.error).toHaveBeenCalledExactlyOnceWith(
        { reason: 'store_failed' },
        expect.any(String),
      );
      expect(await remaining()).toBe(0);
    },
  );

  it('logs counts and error codes, and nothing about people or rooms', async () => {
    const actor = await queue(3);
    const rejected = failure({ reason: 'rejected', status: 403, errcode: 'M_FORBIDDEN' });
    withSession.mockResolvedValueOnce(rejected).mockResolvedValueOnce(rejected);
    await worker.drainOnce();
    expect(log.warn.mock.calls).toEqual([
      [{ count: 2, reason: 'rejected', status: 403, errcode: 'M_FORBIDDEN' }, expect.any(String)],
    ]);
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain(actor.localpart);
  });
});
