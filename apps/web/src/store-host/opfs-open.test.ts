// OPFS open retry policy (05-FIX-opfs-reload-handle). On reload, the previous document's DB worker
// can still hold the store's sync access handles. The new worker must wait for them with bounded
// backoff, fail fast on any other error, and never let a failed attempt delete the pool.
// Deterministic: the clock and sleep are injected; nothing here touches real timers or OPFS.

import { describe, expect, it } from 'vitest';
import {
  isAccessHandleContention,
  OPFS_OPEN_RETRY,
  openSahPool,
  type RetryDeps,
  retryOnContention,
  type SahPoolInstallOptions,
} from './opfs-open.js';

const CHROMIUM_MESSAGE =
  "Failed to execute 'createSyncAccessHandle' on 'FileSystemFileHandle': Access Handles cannot be created if there is another open Access Handle or Writable stream associated with the same file.";

const contention = (): Error => {
  const err = new Error(CHROMIUM_MESSAGE);
  err.name = 'NoModificationAllowedError';
  return err;
};

/** A fake clock whose sleep advances time and records each wait. */
const fakeTime = (): RetryDeps & { readonly sleeps: number[] } => {
  let t = 0;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    sleeps,
  };
};

/** An attempt that throws `errors` in order, then resolves `value`. */
const scripted = <T>(errors: readonly unknown[], value: T) => {
  let calls = 0;
  const attempt = async (): Promise<T> => {
    const err = errors[calls];
    calls += 1;
    if (err !== undefined) throw err;
    return value;
  };
  return { attempt, calls: () => calls };
};

describe('isAccessHandleContention', () => {
  it('matches the DOMException name Chromium throws', () => {
    const err = new Error('anything');
    err.name = 'NoModificationAllowedError';
    expect(isAccessHandleContention(err)).toBe(true);
  });

  it('matches the message alone (errors that crossed a worker boundary lose their name)', () => {
    expect(isAccessHandleContention(new Error(CHROMIUM_MESSAGE))).toBe(true);
  });

  it('rejects every other failure', () => {
    expect(isAccessHandleContention(new Error('Missing required OPFS APIs.'))).toBe(false);
    const quota = new Error('quota');
    quota.name = 'QuotaExceededError';
    expect(isAccessHandleContention(quota)).toBe(false);
    expect(isAccessHandleContention('NoModificationAllowedError')).toBe(false);
    expect(isAccessHandleContention(null)).toBe(false);
    expect(isAccessHandleContention(undefined)).toBe(false);
    expect(isAccessHandleContention({ message: 42 })).toBe(false);
  });
});

describe('retryOnContention', () => {
  it('returns at once when the first attempt succeeds', async () => {
    const time = fakeTime();
    const s = scripted([], 'ok');
    await expect(retryOnContention(s.attempt, time)).resolves.toBe('ok');
    expect(s.calls()).toBe(1);
    expect(time.sleeps).toEqual([]);
  });

  it('waits 50 ms doubling while the handles are held, then succeeds', async () => {
    const time = fakeTime();
    const s = scripted([contention(), contention(), contention(), contention()], 'pool');
    await expect(retryOnContention(s.attempt, time)).resolves.toBe('pool');
    expect(s.calls()).toBe(5);
    expect(time.sleeps).toEqual([50, 100, 200, 400]);
  });

  it('caps each wait at 1 s and gives up once the next wait would pass the 5 s budget', async () => {
    const time = fakeTime();
    const errors = Array.from({ length: 50 }, contention);
    const s = scripted(errors, 'never');
    await expect(retryOnContention(s.attempt, time)).rejects.toThrow(CHROMIUM_MESSAGE);
    // 50+100+200+400+800 = 1550, then 1000 ms waits up to 4550; one more 1000 would reach 5550 > 5000.
    expect(time.sleeps).toEqual([50, 100, 200, 400, 800, 1000, 1000, 1000]);
    expect(time.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(OPFS_OPEN_RETRY.budgetMs);
    expect(s.calls()).toBe(time.sleeps.length + 1);
  });

  it('counts the time the attempts themselves take against the budget', async () => {
    let t = 0;
    const sleeps: number[] = [];
    const deps: RetryDeps = {
      now: () => t,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
    };
    const attempt = async (): Promise<never> => {
      t += 2_000; // a slow OPFS directory walk under load
      throw contention();
    };
    await expect(retryOnContention(attempt, deps)).rejects.toThrow(CHROMIUM_MESSAGE);
    // 2000 elapsed + 50 → wait; 4050 + 100 → wait; 6150 + 200 > 5000 → stop.
    expect(sleeps).toEqual([50, 100]);
  });

  it('fails at once on any error that is not contention', async () => {
    const time = fakeTime();
    const s = scripted([new Error('Missing required OPFS APIs.')], 'never');
    await expect(retryOnContention(s.attempt, time)).rejects.toThrow('Missing required OPFS APIs.');
    expect(s.calls()).toBe(1);
    expect(time.sleeps).toEqual([]);
  });

  it('stops retrying when a later attempt fails for another reason', async () => {
    const time = fakeTime();
    const s = scripted([contention(), new Error('disk I/O error')], 'never');
    await expect(retryOnContention(s.attempt, time)).rejects.toThrow('disk I/O error');
    expect(s.calls()).toBe(2);
    expect(time.sleeps).toEqual([50]);
  });

  it('honours an injected policy', async () => {
    const time = fakeTime();
    const s = scripted([contention(), contention(), contention()], 'never');
    const policy = { initialDelayMs: 10, maxDelayMs: 15, budgetMs: 30 };
    await expect(retryOnContention(s.attempt, { ...time, policy })).rejects.toThrow(
      CHROMIUM_MESSAGE,
    );
    expect(time.sleeps).toEqual([10, 15]);
  });
});

describe('openSahPool', () => {
  const pool = { kind: 'pool' } as const;

  it('installs with options that never delete the pool and allow a retry after a failure', async () => {
    const seen: SahPoolInstallOptions[] = [];
    const result = await openSahPool(
      async (options) => {
        seen.push(options);
        return pool;
      },
      'dayflow-opfs',
      fakeTime(),
    );
    expect(result).toBe(pool);
    expect(seen).toEqual([
      { name: 'dayflow-opfs', preserveOnInitFailure: true, forceReinitIfPreviouslyFailed: true },
    ]);
  });

  it('retries the install while the previous document still holds the handles', async () => {
    const time = fakeTime();
    let calls = 0;
    const result = await openSahPool(
      async () => {
        calls += 1;
        if (calls < 3) throw contention();
        return pool;
      },
      'dayflow-opfs',
      time,
    );
    expect(result).toBe(pool);
    expect(calls).toBe(3);
    expect(time.sleeps).toEqual([50, 100]);
  });

  it('surfaces a non-contention install failure unchanged', async () => {
    const time = fakeTime();
    await expect(
      openSahPool(
        async () => {
          throw new Error('Missing required OPFS APIs.');
        },
        'dayflow-opfs',
        time,
      ),
    ).rejects.toThrow('Missing required OPFS APIs.');
    expect(time.sleeps).toEqual([]);
  });
});
