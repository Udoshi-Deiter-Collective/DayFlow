import type { FastifyBaseLogger } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  MatrixClient,
  MatrixFailure,
  MatrixResult,
  MatrixSessionActions,
} from './matrix-client.js';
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

const noAnswer = async () => failure({ status: 500 });
const noActions: MatrixSessionActions = {
  sharedRooms: noAnswer,
  leave: noAnswer,
  ignoredUsers: noAnswer,
  setIgnoredUsers: noAnswer,
};

describe('room worker', () => {
  let actors: Actors;
  let store: SafetyStore;
  let withSession: ReturnType<typeof vi.fn<MatrixClient['withSession']>>;
  let log: { readonly warn: ReturnType<typeof vi.fn>; readonly error: ReturnType<typeof vi.fn> };
  let worker: RoomWorker;

  /** Without the second run of each job, which has a test of its own. */
  const completeForGood: SafetyStore['completeRoomJob'] = async (id, version) => {
    await store.completeRoomJob(id, version);
    await store.completeRoomJob(id, version);
  };
  const build = (over: Partial<SafetyStore> = {}): RoomWorker =>
    createRoomWorker({
      store: { ...store, completeRoomJob: completeForGood, ...over },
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
    let count = 0;
    // One claim takes one job of each person.
    for (;;) {
      const jobs = await store.claimRoomJobs(1000, HOUR);
      if (jobs.length === 0) return count;
      count += jobs.length;
    }
  };
  /** The login works, and then something about this one job fails. */
  const failAfterLogin =
    (over: Partial<MatrixFailure> = {}): MatrixClient['withSession'] =>
    async (_device, work) => {
      await work(noActions);
      return failure({ status: 500, ...over });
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

  it('works as the person who acted, on the device of the job', async () => {
    const actor = await queue(25);
    const claimRoomJobs = vi.spyOn(store, 'claimRoomJobs');
    worker = build();
    await worker.drainOnce();
    expect(workedAs()).toEqual(Array(25).fill(actor.localpart));
    expect(new Set(withSession.mock.calls.map(([d]) => d.matrixDeviceId)).size).toBe(25);
    expect(claimRoomJobs).toHaveBeenCalledWith(10, MINUTE, []);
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

  it('does each job a second time after it succeeded, and then no more (D-62)', async () => {
    worker = build({ completeRoomJob: store.completeRoomJob });
    await queue(1);
    worker.start();
    worker.kick();
    await vi.advanceTimersByTimeAsync(9 * SECOND);
    expect(withSession).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6 * SECOND);
    expect(withSession).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(withSession).toHaveBeenCalledTimes(2);
    const [first, second] = withSession.mock.calls;
    expect(second?.[0]).toEqual(first?.[0]);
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

  it('polls every 5 seconds once started, and stop waits for the running job', async () => {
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
    await vi.advanceTimersByTimeAsync(SECOND - 1);
    expect(isStopped).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await stopping;
    expect(vi.getTimerCount()).toBe(0);
    worker.kick();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(withSession).toHaveBeenCalledTimes(1);
    expect(await remaining()).toBe(11);
  });

  it.each(['claimRoomJobs', 'completeRoomJob', 'rescheduleRoomJob'] as const)(
    'survives a store whose %s throws',
    async (method) => {
      await queue(1);
      if (method === 'rescheduleRoomJob') withSession.mockResolvedValueOnce(failure());
      const original = { ...store, completeRoomJob: completeForGood }[method] as (
        ...args: unknown[]
      ) => Promise<never>;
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

  describe('is fair between people and between jobs (D-59)', () => {
    /** Work that ends when the test says so. */
    const hangFor = (...actors_: readonly Someone[]) => {
      const waiting: (() => void)[] = [];
      const names = new Set(actors_.map(({ localpart }) => localpart));
      withSession.mockImplementation(async ({ localpart }) => {
        if (names.has(localpart)) await new Promise<void>((resolve) => waiting.push(resolve));
        return done;
      });
      return { waiting, release: () => waiting.shift()?.() };
    };
    const callsOf = (who: Someone): number =>
      workedAs().filter((localpart) => localpart === who.localpart).length;

    it('ten hanging jobs of one person hold up nobody else', async () => {
      const ann = await queue(10);
      const { waiting } = hangFor(ann);
      const ben = await queue(3);
      worker.kick();
      await vi.advanceTimersByTimeAsync(0);
      expect(callsOf(ann)).toBe(1);
      expect(callsOf(ben)).toBe(3);
      // Work that arrives while Ann's job still hangs, with a kick and without one.
      const cem = await queue(1);
      worker.kick();
      await vi.advanceTimersByTimeAsync(0);
      expect(callsOf(cem)).toBe(1);
      worker.start();
      const dan = await queue(1);
      await vi.advanceTimersByTimeAsync(5 * SECOND);
      expect(callsOf(dan)).toBe(1);
      expect(callsOf(ann)).toBe(1);
      for (let i = 0; i < 10; i += 1) {
        waiting.shift()?.();
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(callsOf(ann)).toBe(10);
      expect(await remaining()).toBe(0);
    });

    it('takes the next job as soon as one ends, with ten people at a time at most', async () => {
      const people: Someone[] = [];
      for (let i = 0; i < 12; i += 1) people.push(await queue(1));
      const { release } = hangFor(...people);
      worker.kick();
      await vi.advanceTimersByTimeAsync(0);
      expect(withSession).toHaveBeenCalledTimes(10);
      worker.kick();
      await vi.advanceTimersByTimeAsync(0);
      expect(withSession).toHaveBeenCalledTimes(10);
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect(withSession).toHaveBeenCalledTimes(11);
      while (withSession.mock.settledResults.some(({ type }) => type === 'incomplete')) {
        release();
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(await remaining()).toBe(0);
    });

    it('never does two jobs of one person at once, also when one outlasts its lease', async () => {
      const ann = await queue(2);
      const { release } = hangFor(ann);
      worker.start();
      await vi.advanceTimersByTimeAsync(10 * MINUTE);
      expect(callsOf(ann)).toBe(1);
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect(callsOf(ann)).toBe(2);
      release();
      await vi.advanceTimersByTimeAsync(0);
      await worker.stop();
    });

    it('tries a job that keeps failing ever more rarely, up to once an hour', async () => {
      await queue(1);
      const times: number[] = [];
      withSession.mockImplementation((device, work) => {
        times.push(Date.now());
        return failAfterLogin()(device, work);
      });
      worker.start();
      await vi.advanceTimersByTimeAsync(24 * HOUR);
      const waits = times.slice(1).map((at, i) => at - (times[i] ?? 0));
      expect(waits.slice(0, 11)).toEqual([...waits.slice(0, 11)].sort((a, b) => a - b));
      expect(waits.length).toBeLessThan(40);
      expect(Math.max(...waits)).toBeGreaterThanOrEqual(HOUR);
      expect(Math.max(...waits)).toBeLessThanOrEqual(HOUR + 5 * SECOND);
    });

    it('also when Synapse refuses the login of this one person', async () => {
      await queue(1);
      withSession.mockResolvedValue(failure({ reason: 'rejected', status: 403 }));
      worker.start();
      await vi.advanceTimersByTimeAsync(24 * HOUR);
      expect(withSession.mock.calls.length).toBeLessThan(40);
    });

    it('does a new block of a person at once, whatever failed before', async () => {
      const ann = await queue(12);
      withSession.mockImplementation(failAfterLogin());
      worker.start();
      await vi.advanceTimersByTimeAsync(6 * HOUR);
      const done_: string[] = [];
      withSession.mockImplementation(async (device, work) => {
        // Only the new job works. The old ones go on failing.
        if (old.has(device.matrixDeviceId)) {
          await sleep(15 * SECOND);
          return failAfterLogin()(device, work);
        }
        done_.push(device.localpart);
        return done;
      });
      const old = new Set(withSession.mock.calls.map(([d]) => d.matrixDeviceId));
      expect(old.size).toBe(12);
      vi.setSystemTime(Date.now() + 2 * HOUR); // now all the old ones are due
      await vi.advanceTimersByTimeAsync(5 * SECOND);
      await block(ann, await newPerson());
      worker.kick();
      // One that was already running may end first.
      await vi.advanceTimersByTimeAsync(15 * SECOND);
      expect(done_).toEqual([ann.localpart]);
      const stopping = worker.stop();
      await vi.advanceTimersByTimeAsync(MINUTE);
      await stopping;
    });

    it('stops asking a Synapse that does not answer, until the next poll', async () => {
      for (let i = 0; i < 40; i += 1) await queue(1);
      withSession.mockResolvedValue(failure());
      await worker.drainOnce();
      expect(withSession.mock.calls.length).toBeLessThan(20);
      withSession.mockResolvedValue(done);
      worker.start();
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(await remaining()).toBe(0);
    });
  });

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
