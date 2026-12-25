import { MatrixError } from 'matrix-js-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startAgain } from './start-again.js';
import { passesSuccessTest } from './success-test.js';
import { complete, type Fake, fake, KEY, steps, type World } from './world.test-support.js';

vi.mock('./success-test.js', () => ({ passesSuccessTest: vi.fn(async () => true) }));
beforeEach(() => vi.mocked(passesSuccessTest).mockReset().mockResolvedValue(true));
afterEach(() => vi.useRealTimers());

/** Ann on a new browser: the server has her whole setup, this device has none of its keys. */
const lostAll = (): World => ({ ...complete(), held: null, isSigned: false, backupKeyFor: null });
const OLD = { storageKeyId: 'k1', identityKey: 'M1', backupVersion: '1' };

/** What the SDK does after the server took the new identity. */
const removeTheOld = (f: Fake): void => {
  f.world.backup = { version: '2', count: 0 };
  f.world.backupKeyFor = '2';
  f.world.storage = null;
};
const wholeReset = (f: Fake, server?: () => void): void => {
  f.reset = async (authenticate) => {
    await authenticate(() => f.upload('M2', server));
    removeTheOld(f);
  };
};
const refusal = (): never => {
  throw new MatrixError({ errcode: 'M_FORBIDDEN' }, 403);
};

describe('starting again', () => {
  it('ties the permission to the new key, resets, and saves the confirmed key at once', async () => {
    const f = fake(lostAll());
    const order: string[] = [];
    f.bind.mockImplementation(async () => {
      order.push('tied');
      return true;
    });
    wholeReset(f, () => order.push('uploaded'));
    const { seen, onStep } = steps();

    expect(await startAgain(f.deps, KEY, 'p1', onStep)).toBe('start_again');
    expect(f.bind.mock.calls).toEqual([['p1', 'M2']]);
    expect(order).toEqual(['tied', 'uploaded']);
    // The SDK made the new backup, so only its key is stored.
    expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: false }]]);
    expect(f.world.storage?.name).toBe('dayflow:M2');
    expect(seen).toEqual([1, 2, 3, 3]);
    expect(f.world.record).toBeNull();
  });

  it('writes the record with the marks of the old setup before anything is asked for', async () => {
    const f = fake(lostAll());
    f.bind.mockImplementation(async () => {
      expect(f.world.record).toEqual({
        ...{ path: 'start_again', reason: null, startedAt: 7 },
        before: OLD,
      });
      return true;
    });
    wholeReset(f);
    await startAgain(f.deps, KEY, 'p1', () => undefined);
    expect.assertions(1);
  });

  it('works after an interrupted first setup whose keys this browser lost', async () => {
    const f = fake({ ...lostAll(), storage: null, backup: null });
    wholeReset(f);
    expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toBe('start_again');
  });

  it('is refused without keys on the server: that is a first setup', async () => {
    const f = fake({ ...lostAll(), identity: null, storage: null, backup: null });
    wholeReset(f);
    expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toEqual({ kind: 'refused' });
    expect(f.bind).not.toHaveBeenCalled();
    expect(f.world.record).toBeNull();
  });

  it.each([
    ['says no', async (): Promise<boolean> => false],
    ['does not answer', async (): Promise<boolean> => Promise.reject(new Error('offline'))],
  ])('the relay %s: refused, and nothing has left the browser', async (_name, answer) => {
    const f = fake(lostAll());
    f.bind.mockImplementation(answer);
    const server = vi.fn();
    wholeReset(f, server);
    const { seen, onStep } = steps();

    expect(await startAgain(f.deps, KEY, 'p1', onStep)).toEqual({ kind: 'refused' });
    expect(server).not.toHaveBeenCalled();
    expect(f.world).toMatchObject({ identity: 'M1', backup: { version: '1' } });
    expect(f.bootstrap).not.toHaveBeenCalled();
    expect(seen).toEqual([1]);
    expect(f.world.record).toBeNull();
  });

  it('the server refuses the upload: refused, by a fresh answer that nothing changed', async () => {
    const f = fake(lostAll());
    wholeReset(f, refusal);
    expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toEqual({ kind: 'refused' });
    expect(f.world.identity).toBe('M1');
    expect(f.world.record).toBeNull();
  });

  it('a refusal is not believed if the identity on the server is another by then', async () => {
    const f = fake(lostAll());
    wholeReset(f, () => {
      f.world.identity = 'M9';
      refusal();
    });
    expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toEqual({ kind: 'uncertain' });
    expect(f.world.record?.before).toEqual(OLD);
  });

  it('a refusal without a fresh answer afterwards is uncertain', async () => {
    const f = fake(lostAll());
    wholeReset(f, () => {
      f.world.isOnline = false;
      refusal();
    });
    expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toEqual({ kind: 'uncertain' });
    expect(f.world.record).not.toBeNull();
  });

  it('sends the identical upload again after a lost answer, and ties it only once', async () => {
    vi.useFakeTimers();
    const f = fake(lostAll());
    let tries = 0;
    wholeReset(f, () => {
      tries += 1;
      if (tries === 1) throw new Error('connection lost');
    });
    const running = startAgain(f.deps, KEY, 'p1', () => undefined);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await running).toBe('start_again');
    expect(tries).toBe(2);
    expect(f.bind).toHaveBeenCalledTimes(1);
  });

  it('the client closes while the upload has no answer: uncertain, and the record stays', async () => {
    const f = fake(lostAll());
    wholeReset(f, () => {
      f.stopping.abort();
      f.world.isOnline = false;
      throw new Error('connection lost');
    });
    expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toEqual({ kind: 'uncertain' });
    expect(f.world.record?.path).toBe('start_again');
  });

  describe('interrupted after the server took the new identity', () => {
    it('the old backup and key storage are still there: both are replaced', async () => {
      const f = fake(lostAll());
      f.reset = async (authenticate) => {
        await authenticate(() => f.upload('M2'));
        throw new Error('connection lost');
      };
      expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toBe('start_again');
      expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: true }]]);
      expect(f.world.backup?.version).not.toBe('1');
      expect(f.world.storage?.name).toBe('dayflow:M2');
    });

    it('the backups were deleted and none was made: one is made', async () => {
      const f = fake(lostAll());
      f.reset = async (authenticate) => {
        await authenticate(() => f.upload('M2'));
        f.world.backup = null;
        f.world.storage = null;
        throw new Error('connection lost');
      };
      expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toBe('start_again');
      expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: true }]]);
    });

    it('the signature of this device is missing: it is added before the key is saved', async () => {
      const f = fake(lostAll());
      f.reset = async (authenticate) => {
        await authenticate(() => f.upload('M2'));
        f.world.isSigned = false;
        throw new Error('connection lost');
      };
      expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toBe('start_again');
      expect(f.sign).toHaveBeenCalled();
      expect(f.world.isSigned).toBe(true);
    });

    it('no answer any more: uncertain, never refused, and the record stays', async () => {
      const f = fake(lostAll());
      f.reset = async (authenticate) => {
        await authenticate(() => f.upload('M2'));
        f.world.isOnline = false;
        throw new Error('connection lost');
      };
      expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toEqual({ kind: 'uncertain' });
      expect(f.world.record?.before).toEqual(OLD);
    });

    it('the private keys are not here: uncertain, and `resume` will ask for a reset', async () => {
      const f = fake(lostAll());
      f.reset = async (authenticate) => {
        await authenticate(() => f.upload('M2'));
        f.world.held = null;
      };
      expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toEqual({ kind: 'uncertain' });
      expect(f.bootstrap).not.toHaveBeenCalled();
    });
  });

  it('is not done before the success test has passed', async () => {
    vi.mocked(passesSuccessTest).mockResolvedValue(false);
    const f = fake(lostAll());
    wholeReset(f);
    expect(await startAgain(f.deps, KEY, 'p1', () => undefined)).toEqual({ kind: 'uncertain' });
    expect(f.world.record).not.toBeNull();
  });

  it('lets no upload through once the path is over', async () => {
    const f = fake(lostAll());
    wholeReset(f);
    await startAgain(f.deps, KEY, 'p1', () => undefined);
    await expect(f.upload('M3')).rejects.toThrow('no_new_identity');
    expect(f.world.identity).toBe('M2');
  });
});
