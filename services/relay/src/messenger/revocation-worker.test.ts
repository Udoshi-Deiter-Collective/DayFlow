import type { FastifyBaseLogger } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newMatrixIdentifiers } from './identifiers.js';
import type { MatrixClient, MatrixFailure, MatrixResult } from './matrix-client.js';
import { createMemoryMessengerStore } from './memory-store.js';
import {
  createRevocationWorker,
  type RevocationWorker,
  retryDelayMs,
} from './revocation-worker.js';
import type { MatrixDevice, MessengerStore } from './store.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const failure = (over: Partial<MatrixFailure> = {}): MatrixFailure => ({
  ok: false,
  reason: 'unavailable',
  status: null,
  errcode: null,
  retryAfterMs: null,
  ...over,
});
const ended: MatrixResult<null> = { ok: true, value: null };
const rejected = failure({ reason: 'rejected', status: 403, errcode: 'M_FORBIDDEN' });
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('retryDelayMs', () => {
  it('doubles from 1 second up to 30', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => retryDelayMs(n, null) / SECOND)).toEqual([
      1, 2, 4, 8, 16, 30, 30,
    ]);
  });

  it('never exceeds 30 seconds, whatever the attempt count', () => {
    for (const attempts of [8, 31, 32, 33, 1024, 2 ** 31 - 1]) {
      expect(retryDelayMs(attempts, null)).toBe(30 * SECOND);
    }
  });

  it('waits the longer of the backoff and the delay Synapse asked for', () => {
    expect(retryDelayMs(1, 2500)).toBe(2500);
    expect(retryDelayMs(6, 2500)).toBe(30 * SECOND);
    expect(retryDelayMs(1, 333_000)).toBe(333_000);
  });

  it('limits an absurd delay, which would not fit the database column either', () => {
    expect(retryDelayMs(1, Number.MAX_SAFE_INTEGER)).toBe(10 * MINUTE);
  });
});

describe('revocation worker', () => {
  let store: MessengerStore;
  let endSession: ReturnType<typeof vi.fn<MatrixClient['endSession']>>;
  let log: { readonly warn: ReturnType<typeof vi.fn>; readonly error: ReturnType<typeof vi.fn> };
  let worker: RevocationWorker;

  const build = (over: Partial<MessengerStore> = {}): RevocationWorker =>
    createRevocationWorker({
      store: { ...store, ...over },
      matrix: { endSession, startSession: vi.fn() },
      log: log as unknown as FastifyBaseLogger,
    });
  const queue = async (count: number): Promise<readonly MatrixDevice[]> => {
    const devices = Array.from({ length: count }, newMatrixIdentifiers);
    for (const device of devices) await store.enqueueRevocation(device);
    return devices;
  };
  const endedIds = (): readonly string[] =>
    endSession.mock.calls.map(([device]) => device.matrixDeviceId);
  /** Rows left in the queue, due or not. Moves the clock, so call it last. */
  const remaining = async (): Promise<number> => {
    vi.setSystemTime(Date.now() + HOUR);
    return (await store.claimDue(1000, 1)).length;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    store = createMemoryMessengerStore();
    endSession = vi.fn<MatrixClient['endSession']>(async () => ended);
    log = { warn: vi.fn(), error: vi.fn() };
    worker = build();
  });
  afterEach(async () => {
    vi.useRealTimers();
    await worker.stop();
  });

  it('finishes every due row over several batches of ten', async () => {
    const devices = await queue(25);
    const claimDue = vi.spyOn(store, 'claimDue');
    worker = build();
    await worker.drainOnce();
    expect(new Set(endedIds())).toEqual(new Set(devices.map((d) => d.matrixDeviceId)));
    expect(claimDue).toHaveBeenCalledWith(10, 30 * SECOND);
    expect(log.warn).not.toHaveBeenCalled();
    expect(await remaining()).toBe(0);
  });

  it('works on a batch in parallel', async () => {
    await queue(10);
    endSession.mockImplementation(async () => {
      await sleep(SECOND);
      return ended;
    });
    const drain = worker.drainOnce();
    await vi.advanceTimersByTimeAsync(SECOND);
    await drain;
    expect(endSession).toHaveBeenCalledTimes(10);
  });

  it.each([
    ['the backoff', null, SECOND],
    ['retry_after_ms', 7000, 7 * SECOND],
  ])('retries a failed row after %s', async (_name, retryAfterMs, delay) => {
    await queue(1);
    endSession.mockResolvedValueOnce(
      failure({ reason: 'rate_limited', status: 429, errcode: 'M_LIMIT_EXCEEDED', retryAfterMs }),
    );
    await worker.drainOnce();
    await vi.advanceTimersByTimeAsync(delay - 1);
    await worker.drainOnce();
    expect(endSession).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await worker.drainOnce();
    expect(endSession).toHaveBeenCalledTimes(2);
    expect(await remaining()).toBe(0);
  });

  it('stops after the batch that met an outage', async () => {
    await queue(25);
    endSession.mockResolvedValue(failure());
    await worker.drainOnce();
    expect(endSession).toHaveBeenCalledTimes(10);
  });

  it.each([
    ['is refused', rejected],
    ['gets a server error', failure({ status: 500 })],
  ])('finishes the others although one row always %s', async (_name, result) => {
    const [poison] = await queue(25);
    endSession.mockImplementation(async (device) =>
      device.matrixDeviceId === poison?.matrixDeviceId ? result : ended,
    );
    await worker.drainOnce();
    expect(endSession).toHaveBeenCalledTimes(25);
    expect(await remaining()).toBe(1);
  });

  it('gets past a whole batch of rows that always fail', async () => {
    const devices = await queue(25);
    const poison = new Set(devices.slice(0, 10).map((d) => d.matrixDeviceId));
    endSession.mockImplementation(async (device) =>
      poison.has(device.matrixDeviceId) ? failure({ status: 500 }) : ended,
    );
    worker.start();
    await vi.advanceTimersByTimeAsync(10 * SECOND);
    expect(await remaining()).toBe(10);
  });

  it('processes a row again that was queued again during its logout', async () => {
    const [device] = await queue(1);
    if (!device) throw new Error('nothing queued');
    endSession.mockImplementationOnce(async () => {
      await store.enqueueRevocation(device);
      return ended;
    });
    await worker.drainOnce();
    expect(endSession).toHaveBeenCalledTimes(2);
    expect(await remaining()).toBe(0);
  });

  describe('60-second limit after an outage', () => {
    // The offsets move the moment of return through one whole cycle of backoff, poll and timeout.
    it.each(Array.from({ length: 41 }, (_, i) => i))(
      'finishes 50 rows within 60 seconds after 10 minutes and %i seconds down',
      async (offset) => {
        const devices = await queue(50);
        let isUp = false;
        const live = new Set(devices.map((d) => d.matrixDeviceId));
        endSession.mockImplementation(async (device) => {
          if (!isUp) {
            await sleep(10 * SECOND); // the login and the logout both time out
            return failure();
          }
          await sleep(100);
          live.delete(device.matrixDeviceId);
          return ended;
        });
        worker.start();
        await vi.advanceTimersByTimeAsync(10 * MINUTE + offset * SECOND);
        expect(live.size).toBe(50);
        isUp = true;
        await vi.advanceTimersByTimeAsync(60 * SECOND);
        expect(live.size).toBe(0);
        expect(await remaining()).toBe(0);
      },
    );

    it('holds for a row that is queued again after many attempts', async () => {
      const [device] = await queue(1);
      if (!device) throw new Error('nothing queued');
      for (let i = 0; i < 2000; i += 1) await store.claimDue(1, 0);
      endSession.mockResolvedValue(failure());
      worker.start();
      await vi.advanceTimersByTimeAsync(10 * MINUTE);

      // The new request is tried at once and fails, so it now waits the longest backoff.
      await store.enqueueRevocation(device);
      endSession.mockClear();
      worker.kick();
      await vi.advanceTimersByTimeAsync(1);
      expect(endSession).toHaveBeenCalledTimes(1);

      endSession.mockClear();
      endSession.mockResolvedValue(ended);
      await vi.advanceTimersByTimeAsync(60 * SECOND);
      expect(endSession).toHaveBeenCalledTimes(1);
      expect(await remaining()).toBe(0);
    });

    it('holds for a row that a crashed relay had claimed', async () => {
      await queue(1);
      await store.claimDue(1, 30 * SECOND);
      worker.start();
      await vi.advanceTimersByTimeAsync(60 * SECOND);
      expect(endSession).toHaveBeenCalledTimes(1);
    });
  });

  describe('expired sign-ins', () => {
    it('looks for them with the first poll and then once a minute', async () => {
      const endExpired = vi.fn(async () => 0);
      worker = build({ endExpired });
      worker.start();
      await vi.advanceTimersByTimeAsync(5 * SECOND);
      expect(endExpired).toHaveBeenCalledExactlyOnceWith(100);
      await vi.advanceTimersByTimeAsync(MINUTE - SECOND);
      expect(endExpired).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(SECOND);
      expect(endExpired).toHaveBeenCalledTimes(2);
    });

    it('ends what it finds in the same poll, and goes on after a full batch', async () => {
      const [device] = Array.from({ length: 1 }, newMatrixIdentifiers);
      if (!device) throw new Error('no device');
      const endExpired = vi
        .fn(async () => 0)
        .mockResolvedValueOnce(100)
        .mockImplementationOnce(async () => {
          await store.enqueueRevocation(device);
          return 1;
        });
      worker = build({ endExpired });
      worker.start();
      await vi.advanceTimersByTimeAsync(5 * SECOND);
      expect(endExpired).toHaveBeenCalledTimes(2);
      expect(endedIds()).toEqual([device.matrixDeviceId]);
    });

    it('looks although a drain is still busy with an outage', async () => {
      await queue(1);
      endSession.mockImplementation(async () => {
        await sleep(HOUR);
        return failure();
      });
      const endExpired = vi.fn(async () => 0);
      worker = build({ endExpired });
      worker.start();
      await vi.advanceTimersByTimeAsync(3 * MINUTE);
      expect(endExpired).toHaveBeenCalledTimes(3);
      endSession.mockResolvedValue(ended);
      await vi.advanceTimersByTimeAsync(HOUR);
    });

    it('goes on with the queue when the look-up fails, and tries again', async () => {
      await queue(1);
      const endExpired = vi.fn(async () => 0).mockRejectedValueOnce(new Error('secret detail'));
      worker = build({ endExpired });
      worker.start();
      await vi.advanceTimersByTimeAsync(5 * SECOND);
      expect(endSession).toHaveBeenCalledTimes(1);
      expect(log.error.mock.calls).toEqual([[{ reason: 'store_failed' }, expect.any(String)]]);
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(endExpired).toHaveBeenCalledTimes(2);
    });

    it('stop waits for the running look-up, and start resumes them', async () => {
      const endExpired = vi.fn(async () => {
        await sleep(SECOND);
        return 100;
      });
      worker = build({ endExpired });
      worker.start();
      await vi.advanceTimersByTimeAsync(5 * SECOND);
      let isStopped = false;
      const stopping = worker.stop().then(() => {
        isStopped = true;
      });
      await vi.advanceTimersByTimeAsync(SECOND - 1);
      expect(isStopped).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await stopping;
      expect(endExpired).toHaveBeenCalledTimes(1);

      await worker.expireOnce(); // does nothing, and must not get stuck
      expect(endExpired).toHaveBeenCalledTimes(1);
      endExpired.mockResolvedValue(0);
      worker.start();
      await vi.advanceTimersByTimeAsync(MINUTE + 5 * SECOND);
      expect(endExpired).toHaveBeenCalledTimes(2);
    });
  });

  describe('kick, start and stop', () => {
    it('kick works without start', async () => {
      await queue(1);
      worker.kick();
      await vi.advanceTimersByTimeAsync(0);
      expect(endSession).toHaveBeenCalledTimes(1);
    });

    it('several kicks during a drain lead to exactly one more', async () => {
      await queue(1);
      const claimDue = vi.spyOn(store, 'claimDue');
      worker = build();
      endSession.mockImplementation(async () => {
        await sleep(SECOND);
        return ended;
      });
      worker.kick();
      await vi.advanceTimersByTimeAsync(500);
      worker.kick();
      worker.kick();
      await vi.advanceTimersByTimeAsync(MINUTE);
      // Each drain ends with a claim that finds nothing: one row and nothing, then nothing.
      expect(claimDue).toHaveBeenCalledTimes(3);
    });

    it('polls every 5 seconds, and once when started twice', async () => {
      const claimDue = vi.spyOn(store, 'claimDue');
      worker = build();
      worker.start();
      worker.start();
      await vi.advanceTimersByTimeAsync(10 * SECOND);
      expect(claimDue).toHaveBeenCalledTimes(2);
    });

    it('stop clears the timer, waits for the running batch and starts no other', async () => {
      await queue(25);
      endSession.mockImplementation(async () => {
        await sleep(SECOND);
        return ended;
      });
      worker.start();
      worker.kick();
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
      expect(endSession).toHaveBeenCalledTimes(10);
      expect(await remaining()).toBe(15);
    });
  });

  describe('errors and logs', () => {
    it.each(['claimDue', 'complete', 'reschedule'] as const)(
      'survives a store whose %s throws',
      async (method) => {
        await queue(1);
        if (method === 'reschedule') endSession.mockResolvedValueOnce(failure());
        const broken = vi
          .fn<() => Promise<never>>()
          .mockRejectedValueOnce(new Error('secret detail'));
        const original = store[method] as (...args: unknown[]) => Promise<never>;
        broken.mockImplementation((...args: unknown[]) => original(...args));
        worker = build({ [method]: broken });
        worker.start();
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(log.error).toHaveBeenCalledExactlyOnceWith(
          { reason: 'store_failed' },
          expect.any(String),
        );
        expect(await remaining()).toBe(0);
      },
    );

    it('logs counts, reason, status and errcode, and nothing about the user', async () => {
      const devices = await queue(3);
      endSession.mockResolvedValueOnce(rejected).mockResolvedValueOnce(rejected);
      await worker.drainOnce();
      expect(log.warn.mock.calls).toEqual([
        [{ count: 2, reason: 'rejected', status: 403, errcode: 'M_FORBIDDEN' }, expect.any(String)],
      ]);
      const text = JSON.stringify(log.warn.mock.calls);
      for (const { localpart, matrixDeviceId } of devices) {
        expect(text).not.toContain(localpart);
        expect(text).not.toContain(matrixDeviceId);
      }
    });
  });
});
