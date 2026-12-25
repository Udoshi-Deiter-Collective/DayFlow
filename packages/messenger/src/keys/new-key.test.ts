import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewKeyReason } from '../contract.js';
import { conditionsNow, newKey, newKeyRule } from './new-key.js';
import { finish } from './setup.js';
import { passesSuccessTest } from './success-test.js';
import { complete, type Fake, fake, KEY, steps } from './world.test-support.js';

vi.mock('./success-test.js', () => ({ passesSuccessTest: vi.fn(async () => true) }));
beforeEach(() => vi.mocked(passesSuccessTest).mockReset().mockResolvedValue(true));

const changed = (reason: string, halfDone = false) => ({
  kind: 'conditions_changed',
  reason,
  halfDone,
});

describe('a new recovery key', () => {
  it('"lost" keeps the backup of the server and stores its key under the new one', async () => {
    const f = fake();
    const { seen, onStep } = steps();
    expect(await newKey(f.deps, KEY, 'lost', onStep)).toBe('lost');
    expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: false }]]);
    expect(f.forget).not.toHaveBeenCalled();
    expect(f.world.backup).toEqual({ version: '1', count: 4 });
    expect(f.world.storage?.name).toBe('dayflow:M1');
    expect(seen).toEqual([1, 2, 3]);
    expect(f.world.record).toBeNull();
  });

  it('"seen" replaces the backup on a device that has all of it', async () => {
    const f = fake();
    expect(await newKey(f.deps, KEY, 'seen', () => undefined)).toBe('seen');
    expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: true }]]);
    expect(f.world.backup?.version).not.toBe('1');
  });

  it('before a new backup, no message key counts as backed up, so that all of them go into it', async () => {
    const f = fake();
    await newKey(f.deps, KEY, 'seen', () => undefined);
    expect(f.forget).toHaveBeenCalledTimes(1);
    expect(f.forget.mock.invocationCallOrder[0]).toBeLessThan(
      f.bootstrap.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('makes no new backup if the SDK cannot be told so', async () => {
    const f = fake();
    Object.assign(f.deps.crypto, { backupManager: undefined });
    expect(await newKey(f.deps, KEY, 'seen', () => undefined)).toEqual({ kind: 'uncertain' });
    expect(f.bootstrap).not.toHaveBeenCalled();
    expect(f.world.backup).toEqual({ version: '1', count: 4 });
  });

  it('without a backup one is made', async () => {
    const f = fake({ ...complete(), backup: null, backupKeyFor: null });
    expect(await newKey(f.deps, KEY, 'no_backup', () => undefined)).toBe('no_backup');
    expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: true }]]);
  });

  it('"lost" that finds no backup ends as "no backup"', async () => {
    const f = fake({ ...complete(), backup: null, backupKeyFor: null });
    expect(await newKey(f.deps, KEY, 'lost', () => undefined)).toBe('no_backup');
  });

  it('writes the record before the first change, with the reason and the old marks', async () => {
    const f = fake();
    f.beforeLook = (nth) => {
      if (nth === 2)
        expect(f.world.record).toEqual({
          ...{ path: 'new_key', reason: 'seen', startedAt: 7 },
          before: { storageKeyId: 'k1', identityKey: 'M1', backupVersion: '1' },
        });
    };
    await newKey(f.deps, KEY, 'seen', () => undefined);
    expect.assertions(1);
  });

  it.each([
    ['not signed, and no keys to sign with', { isSigned: false, held: null }, 'unconfirmed'],
    ['an identity key is missing', { held: null }, 'keys_missing'],
    ['the key of the backup is missing', { backupKeyFor: null }, 'keys_missing'],
    ['no answer', { isOnline: false }, 'offline'],
  ] as const)('refuses both ways: %s', async (_name, change, reason) => {
    for (const way of ['lost', 'seen'] as const) {
      const f = fake({ ...complete(), ...change });
      expect(await newKey(f.deps, KEY, way, () => undefined)).toEqual(changed(reason));
      expect(f.bootstrap).not.toHaveBeenCalled();
      expect(f.world.record).toBeNull();
    }
  });

  it.each([
    ['a restore is unfinished', { isRestoring: true }, 'not_restored'],
    ['fewer keys than the backup has', { roomKeys: 3 }, 'not_restored'],
  ] as const)('refuses "seen": %s', async (_name, change, reason) => {
    const f = fake({ ...complete(), ...change });
    expect(await newKey(f.deps, KEY, 'seen', () => undefined)).toEqual(changed(reason));
    expect(f.bootstrap).not.toHaveBeenCalled();
    expect(f.world.backup).toEqual({ version: '1', count: 4 });
    // The same device may still take the way that deletes nothing.
    expect(await newKey(f.deps, KEY, 'lost', () => undefined)).toBe('lost');
  });

  it('refuses "seen" while this device is still uploading', async () => {
    const f = fake();
    f.backupState.set('running');
    expect(await newKey(f.deps, KEY, 'seen', () => undefined)).toEqual(
      changed('backup_unfinished'),
    );
  });

  it('counts entries that nobody can open as restored, for their backup version only', async () => {
    const world = { ...complete(), roomKeys: 3 };
    const f = fake({ ...world, unopenable: { version: '1', count: 1 } });
    expect((await conditionsNow(f.deps)).seen).toBeNull();
    const other = fake({ ...world, unopenable: { version: '0', count: 1 } });
    expect((await conditionsNow(other.deps)).seen).toBe('not_restored');
  });

  it('signs this device first if only the signature is missing', async () => {
    const f = fake({ ...complete(), isSigned: false });
    expect(await conditionsNow(f.deps)).toEqual({ lost: null, seen: null, hasBackup: true });
    expect(f.sign).toHaveBeenCalledTimes(1);
  });

  it('says "unconfirmed" if the signature cannot be added', async () => {
    const f = fake({ ...complete(), isSigned: false });
    f.deps.crypto.crossSignDevice = async () => undefined;
    expect((await conditionsNow(f.deps)).lost).toBe('unconfirmed');
  });

  describe('the conditions hold when N1 opens and fail before the call', () => {
    it.each([
      ['seen', (f: Fake): void => f.backupState.set('running'), 'backup_unfinished'],
      [
        'seen',
        (f: Fake): void => {
          f.world.roomKeys = 2;
        },
        'not_restored',
      ],
      [
        'seen',
        (f: Fake): void => {
          f.world.isSigned = false;
        },
        'unconfirmed',
      ],
      [
        'lost',
        (f: Fake): void => {
          f.world.backupKeyFor = null;
        },
        'keys_missing',
      ],
    ] as const)('%s: nothing is deleted', async (way, change, reason) => {
      const f = fake();
      f.beforeLook = (nth) => {
        if (nth === 2) change(f);
      };
      expect(await newKey(f.deps, KEY, way, () => undefined)).toEqual(changed(reason));
      expect(f.bootstrap).not.toHaveBeenCalled();
      expect(f.world.backup).toEqual({ version: '1', count: 4 });
      expect(f.world.record).toBeNull();
    });

    it('"seen": the backup is another by then', async () => {
      const f = fake();
      f.beforeLook = (nth) => {
        if (nth !== 2) return;
        f.world.backup = { version: '9', count: 4 };
        f.world.backupKeyFor = '9';
      };
      expect(await newKey(f.deps, KEY, 'seen', () => undefined)).toEqual(
        changed('backup_appeared'),
      );
      expect(f.bootstrap).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['one that this device has no key for', null],
    ['one whose key came to this device', '9'],
  ])('no backup at the start, %s before the call: nothing is deleted', async (_name, keyFor) => {
    const f = fake({ ...complete(), backup: null, backupKeyFor: null });
    f.beforeLook = (nth) => {
      if (nth !== 2) return;
      f.world.backup = { version: '9', count: 2 };
      f.world.backupKeyFor = keyFor;
    };
    expect(await newKey(f.deps, KEY, 'no_backup', () => undefined)).toEqual(
      changed('backup_appeared'),
    );
    expect(f.bootstrap).not.toHaveBeenCalled();
    expect(f.world.backup).toEqual({ version: '9', count: 2 });
  });

  it('"no backup" is refused while there is one', async () => {
    const f = fake();
    expect(await newKey(f.deps, KEY, 'no_backup', () => undefined)).toEqual(
      changed('backup_appeared'),
    );
    expect(f.world.record).toBeNull();
  });

  it('replaces an empty backup that nobody has the key of', async () => {
    const f = fake({ ...complete(), backup: { version: '1', count: 0 }, backupKeyFor: null });
    expect(await conditionsNow(f.deps)).toEqual({ lost: null, seen: null, hasBackup: false });
    expect(await newKey(f.deps, KEY, 'no_backup', () => undefined)).toBe('no_backup');
    expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: true }]]);
  });

  it('is not done before the success test has passed, and keeps the record', async () => {
    vi.mocked(passesSuccessTest).mockResolvedValue(false);
    const f = fake();
    expect(await newKey(f.deps, KEY, 'lost', () => undefined)).toEqual({ kind: 'uncertain' });
    expect(f.world.record?.reason).toBe('lost');
  });

  it('"lost" is not done if the backup of the server is another afterwards', async () => {
    const f = fake();
    vi.mocked(passesSuccessTest).mockImplementation(async () => {
      f.world.backup = { version: '9', count: 0 };
      return true;
    });
    expect(await newKey(f.deps, KEY, 'lost', () => undefined)).toEqual({ kind: 'uncertain' });
    expect(f.world.record).not.toBeNull();
  });

  it('is uncertain when the connection is lost during the call', async () => {
    const f = fake();
    f.deps.crypto.bootstrapSecretStorage = async () => {
      throw new Error('offline');
    };
    expect(await newKey(f.deps, KEY, 'seen', () => undefined)).toEqual({ kind: 'uncertain' });
    expect(f.world.record?.reason).toBe('seen');
  });
});

describe('finishing a new key that stopped half way', () => {
  /** The new key storage exists, and not all four secrets are in it. */
  const half = (reason: NewKeyReason, world = complete()) => {
    const f = fake({
      ...world,
      storage: { keyId: 'k2', name: 'dayflow:M1', isWhole: false },
      record: {
        ...{ path: 'new_key', reason, startedAt: 1 },
        before: { storageKeyId: 'k1', identityKey: 'M1', backupVersion: '1' },
      },
    });
    const run = () => finish(f.deps, KEY, newKeyRule(f.deps, reason, false), () => undefined);
    return { f, run };
  };

  it('"lost": the backup stays', async () => {
    const { f, run } = half('lost');
    expect(await run()).toBe('lost');
    expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: false }]]);
  });

  it('"seen", the old backup is still there: replaced if the conditions hold now', async () => {
    const { f, run } = half('seen');
    expect(await run()).toBe('seen');
    expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: true }]]);
  });

  it('"seen", the old backup is still there and a condition fails: the backup is kept', async () => {
    const { f, run } = half('seen', { ...complete(), roomKeys: 1 });
    expect(await run()).toEqual(changed('not_restored', true));
    expect(f.bootstrap).not.toHaveBeenCalled();
    expect(f.world.record).not.toBeNull();
  });

  it('"seen", the new backup was made already: it is kept and its key stored', async () => {
    const { f, run } = half('seen', {
      ...complete(),
      backup: { version: '2', count: 4 },
      backupKeyFor: '2',
    });
    expect(await run()).toBe('seen');
    expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: false }]]);
  });

  it('the answer to the creation of the backup was lost: the empty one is replaced', async () => {
    const { f, run } = half('seen', {
      ...complete(),
      backup: { version: '2', count: 0 },
      backupKeyFor: null,
    });
    expect(await run()).toBe('seen');
    expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: true }]]);
  });

  it('"no backup", one of another device has appeared: nothing is deleted', async () => {
    const { f, run } = half('no_backup', {
      ...complete(),
      backup: { version: '9', count: 3 },
      backupKeyFor: null,
    });
    expect(await run()).toEqual(changed('backup_appeared', true));
    expect(f.bootstrap).not.toHaveBeenCalled();
  });
});
