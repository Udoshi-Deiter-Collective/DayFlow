import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessengerKeys, PreparedKey } from '../contract.js';
import type { ResultRecord } from '../local/records.js';
import { createObservable } from '../observable.js';
import { createKeys } from './keys.js';
import { prepareKey } from './recovery-key.js';
import { passesSuccessTest } from './success-test.js';
import { complete, type Fake, fake, type World } from './world.test-support.js';

vi.mock('./success-test.js', () => ({ passesSuccessTest: vi.fn(async () => true) }));
beforeEach(() => vi.mocked(passesSuccessTest).mockReset().mockResolvedValue(true));

const OLD = { storageKeyId: 'k1', identityKey: 'M1', backupVersion: '1' };
const record = (
  path: ResultRecord['path'],
  reason: ResultRecord['reason'] = null,
): ResultRecord => ({
  ...{ path, reason, startedAt: 1 },
  before: OLD,
});

interface Opened {
  readonly f: Fake;
  readonly keys: MessengerKeys;
  readonly unopenable: { version: string; count: number }[];
  readonly rescued: ReturnType<typeof vi.fn<() => Promise<'nothing_to_do' | 'saved'>>>;
}
const open = (world: World = complete()): Opened => {
  const f = fake(world);
  const unopenable: Opened['unopenable'] = [];
  const rescued = vi.fn(async (): Promise<'nothing_to_do' | 'saved'> => 'nothing_to_do');
  const { keys } = createKeys({
    ...f.deps,
    local: {
      ...f.deps.local,
      setRestoring: async (_scope, on) => {
        f.world.isRestoring = on;
      },
      setUnopenable: async (_scope, found) => void unopenable.push(found),
    },
    whenSynced: Promise.resolve(),
    rescue: { run: rescued, settle: async () => undefined, hasKeptStore: createObservable(false) },
  });
  return { f, keys, unopenable, rescued };
};

const confirmed = async (): Promise<PreparedKey> => {
  const text = 'EsT1 2345 6789 abcd efgh ijkm nopq rstu vwxy zABC DEFG HJKL';
  const draft = await prepareKey({
    createRecoveryKeyFromPassphrase: async () => ({
      privateKey: new Uint8Array(32),
      encodedPrivateKey: text,
    }),
  });
  draft.confirms(text.slice(-9));
  return draft.prepared;
};

describe('resume', () => {
  it('is null without a record, and asks nothing', async () => {
    const { f, keys } = open({ ...complete(), isOnline: false });
    expect(await keys.resume()).toBeNull();
    expect(f.sign).not.toHaveBeenCalled();
  });

  it('judges the record of this account by fresh answers, and leaves it where it is', async () => {
    const { f, keys } = open({ ...complete(), record: record('new_key', 'lost') });
    expect(await keys.resume()).toEqual({ path: 'new_key', reason: 'lost', kind: 'unchanged' });
    f.world.storage = { keyId: 'k2', name: 'dayflow:M1', isWhole: true };
    expect(await keys.resume()).toEqual({
      ...{ path: 'new_key', reason: 'lost' },
      ...{ kind: 'done', variant: 'lost' },
    });
    expect(f.world.record).not.toBeNull();
  });

  it('says "no answer" without one, and keeps the record', async () => {
    const { f, keys } = open({ ...complete(), isOnline: false, record: record('start_again') });
    expect(await keys.resume()).toEqual({ path: 'start_again', reason: null, kind: 'no_answer' });
    expect(f.world.record).not.toBeNull();
  });

  it('deletes a record that is obsolete, and nothing else does', async () => {
    const world = { ...complete(), identity: 'M2', held: null, record: record('start_again') };
    const { f, keys } = open({
      ...world,
      storage: { keyId: 'k2', name: 'dayflow:M2', isWhole: true },
    });
    expect((await keys.resume())?.kind).toBe('obsolete');
    expect(f.world.record).toBeNull();
    expect(await keys.resume()).toBeNull();
  });

  it('adds the signature of this device if only that is missing', async () => {
    const world = { ...complete(), isSigned: false, record: record('start_again') };
    const { f, keys } = open({
      ...world,
      ...{ identity: 'M2', held: 'M2' },
      storage: { keyId: 'k2', name: 'dayflow:M2', isWhole: true },
    });
    expect(await keys.resume()).toMatchObject({ kind: 'done', variant: 'start_again' });
    expect(f.sign).toHaveBeenCalled();
  });

  it('tells apart: finish here, or a reset because the keys are not here', async () => {
    const half = { ...complete(), identity: 'M2', record: record('start_again') };
    expect((await open({ ...half, held: 'M2' }).keys.resume())?.kind).toBe('finish');
    expect((await open({ ...half, held: null }).keys.resume())?.kind).toBe('needs_reset');
  });

  it('a record that cannot be read is "no answer" and is not deleted', async () => {
    const { f, keys } = open({ ...complete(), record: record('setup') });
    const setRecord = vi.fn();
    Object.assign(f.deps.local, {
      record: async () => {
        throw new Error('local_record_unreadable');
      },
      setRecord,
    });
    const opened = createKeys({
      ...f.deps,
      local: {
        ...f.deps.local,
        setRestoring: async () => undefined,
        setUnopenable: async () => undefined,
      },
      whenSynced: Promise.resolve(),
      rescue: {
        run: async () => 'nothing_to_do',
        settle: async () => undefined,
        hasKeptStore: createObservable(false),
      },
    });
    expect(await opened.keys.resume()).toEqual({
      ...{ path: 'start_again', reason: null },
      kind: 'no_answer',
    });
    expect(setRecord).not.toHaveBeenCalled();
    expect(await keys.inspect()).toMatchObject({ kind: 'complete' });
  });
});

describe('run', () => {
  it('refuses every path with a key that was not confirmed', async () => {
    const { f, keys } = open();
    const unconfirmed = { kind: 'prepared_key' } as const;
    for (const path of [
      { kind: 'new_key', reason: 'seen' },
      { kind: 'start_again', permissionId: 'p1' },
    ] as const) {
      expect(await keys.run(path, unconfirmed, () => undefined)).toEqual({ kind: 'refused' });
    }
    expect(f.bootstrap).not.toHaveBeenCalled();
    expect(f.bind).not.toHaveBeenCalled();
  });

  it('a new key: done with the variant that happened, after the rescue', async () => {
    const { keys, rescued } = open();
    rescued.mockResolvedValue('saved');
    const result = await keys.run(
      { kind: 'new_key', reason: 'seen' },
      await confirmed(),
      () => undefined,
    );
    expect(result).toEqual({ kind: 'done', variant: 'seen', rescue: 'saved' });
  });

  it('start again: done only after the rescue has run', async () => {
    const { f, keys, rescued } = open({
      ...complete(),
      held: null,
      isSigned: false,
      backupKeyFor: null,
    });
    f.reset = async (authenticate) => {
      await authenticate(() => f.upload('M2'));
      f.world.backup = { version: '2', count: 0 };
      f.world.backupKeyFor = '2';
      f.world.storage = null;
    };
    const path = { kind: 'start_again', permissionId: 'p1' } as const;
    expect(await keys.run(path, await confirmed(), () => undefined)).toEqual({
      kind: 'done',
      variant: 'start_again',
      rescue: 'nothing_to_do',
    });
    expect(rescued).toHaveBeenCalledTimes(1);
  });

  it('finishing a start again replaces the old backup, which the person agreed to lose', async () => {
    const { f, keys } = open({
      ...complete(),
      ...{ identity: 'M2', held: 'M2', backupKeyFor: null },
      record: record('start_again'),
    });
    const result = await keys.run({ kind: 'finish' }, await confirmed(), () => undefined);
    expect(result).toMatchObject({ kind: 'done', variant: 'start_again' });
    expect(f.bootstrap.mock.calls).toEqual([[{ setupNewKeyBackup: true }]]);
  });

  it('finishing a setup never deletes a backup that it has no key for', async () => {
    const { f, keys } = open({
      ...complete(),
      ...{ identity: 'M2', held: 'M2', backupKeyFor: null },
      record: {
        ...record('setup'),
        before: { storageKeyId: null, identityKey: null, backupVersion: null },
      },
    });
    const result = await keys.run({ kind: 'finish' }, await confirmed(), () => undefined);
    expect(result).toEqual({
      kind: 'conditions_changed',
      reason: 'backup_appeared',
      halfDone: true,
    });
    expect(f.bootstrap).not.toHaveBeenCalled();
  });

  it('is uncertain if the rescue cannot end', async () => {
    const { keys, rescued } = open();
    rescued.mockRejectedValue(new Error('no_answer'));
    const result = await keys.run(
      { kind: 'new_key', reason: 'lost' },
      await confirmed(),
      () => undefined,
    );
    expect(result).toEqual({ kind: 'uncertain' });
  });
});

describe('newKeyConditions', () => {
  it('answers from this moment', async () => {
    const { f, keys } = open();
    expect(await keys.newKeyConditions()).toEqual({ lost: null, seen: null, hasBackup: true });
    f.world.isOnline = false;
    expect(await keys.newKeyConditions()).toEqual({
      ...{ lost: 'offline', seen: 'offline' },
      hasBackup: false,
    });
  });
});
