import { describe, expect, it } from 'vitest';
import type { NewKeyReason, PublicMarks } from '../contract.js';
import type { ResultRecord } from '../local/records.js';
import { type Found, judge, variantOf } from './resume.js';

const NONE: PublicMarks = { storageKeyId: null, identityKey: null, backupVersion: null };
const OLD: PublicMarks = { storageKeyId: 'k1', identityKey: 'M1', backupVersion: '1' };

const record = (
  path: ResultRecord['path'],
  reason: NewKeyReason | null = path === 'new_key' ? 'lost' : null,
  before: PublicMarks = path === 'setup' ? NONE : OLD,
): ResultRecord => ({ path, reason, startedAt: 1, before });

const complete = (
  thisDevice: 'ready' | 'unsigned' | 'lacks_keys' | 'other_identity',
  marks: PublicMarks,
): Found => ({ state: { kind: 'complete', thisDevice, marks }, marks });
const unusable = (holdsKeys: boolean, marks: PublicMarks): Found => ({
  state: { kind: 'no_usable_setup', holdsKeys, marks },
  marks,
});

const PATHS = ['setup', 'new_key', 'start_again'] as const;
/** What each path leaves behind when it worked. */
const AFTER: Readonly<Record<ResultRecord['path'], PublicMarks>> = {
  setup: { storageKeyId: 'k1', identityKey: 'M1', backupVersion: '1' },
  new_key: { storageKeyId: 'k2', identityKey: 'M1', backupVersion: '1' },
  start_again: { storageKeyId: 'k2', identityKey: 'M2', backupVersion: '2' },
};
/** The same, stopped half way: the identity or the storage is new, and the storage is not usable. */
const HALF: Readonly<Record<ResultRecord['path'], PublicMarks>> = {
  setup: { storageKeyId: null, identityKey: 'M1', backupVersion: null },
  new_key: { storageKeyId: 'k2', identityKey: 'M1', backupVersion: '1' },
  start_again: { storageKeyId: 'k1', identityKey: 'M2', backupVersion: '1' },
};

describe('judge, one test per cell of the table', () => {
  it.each(PATHS)('%s: new setup complete, this device ready', (path) => {
    expect(judge(record(path), complete('ready', AFTER[path])).kind).toBe('done');
  });

  it.each(PATHS)('%s: nothing changed', (path) => {
    const before = record(path).before;
    const found: Found =
      path === 'setup' ? { state: { kind: 'no_keys' }, marks: NONE } : complete('ready', before);
    expect(judge(record(path), found)).toEqual({ kind: 'unchanged' });
  });

  it.each(PATHS)('%s: nothing changed on a device that could not use the setup', (path) => {
    if (path === 'setup') return;
    expect(judge(record(path), complete('lacks_keys', OLD))).toEqual({ kind: 'unchanged' });
  });

  it.each(
    PATHS.flatMap((path) =>
      (['lacks_keys', 'other_identity'] as const).map((d) => [path, d] as const),
    ),
  )('%s: a complete setup exists, but this device cannot use it (%s)', (path, thisDevice) => {
    expect(judge(record(path), complete(thisDevice, AFTER.start_again))).toEqual({
      kind: 'obsolete',
    });
  });

  it.each(PATHS)('%s: no usable setup, this device holds its keys', (path) => {
    expect(judge(record(path), unusable(true, HALF[path]))).toEqual({ kind: 'finish' });
  });

  it.each([
    ['setup', 'needs_reset'],
    ['new_key', 'obsolete'],
    ['start_again', 'needs_reset'],
  ] as const)('%s: no usable setup, this device does not hold its keys: %s', (path, kind) => {
    expect(judge(record(path), unusable(false, HALF[path]))).toEqual({ kind });
  });

  it.each(PATHS)('%s: no answer', (path) => {
    expect(judge(record(path), null)).toEqual({ kind: 'no_answer' });
  });
});

describe('judge', () => {
  it.each([
    ['storageKeyId', { ...OLD, storageKeyId: 'k2' }],
    ['identityKey', { ...OLD, identityKey: 'M2' }],
    ['backupVersion', { ...OLD, backupVersion: '2' }],
  ] as const)('does not say "nothing changed" if only %s differs', (_name, marks) => {
    expect(judge(record('start_again'), complete('ready', marks)).kind).not.toBe('unchanged');
  });

  it('waits if the signature of this device has not arrived', () => {
    expect(judge(record('new_key'), complete('unsigned', AFTER.new_key))).toEqual({
      kind: 'no_answer',
    });
  });

  it.each(['new_key', 'start_again'] as const)(
    '%s: the identity is gone from the server',
    (path) => {
      expect(judge(record(path), { state: { kind: 'no_keys' }, marks: NONE })).toEqual({
        kind: 'obsolete',
      });
    },
  );
});

describe('the variant follows what happened', () => {
  const other = { ...AFTER.new_key, backupVersion: '2' };
  it.each([
    ['lost', AFTER.new_key, 'lost'],
    ['lost', other, 'no_backup'],
    ['seen', other, 'seen'],
    ['seen', AFTER.new_key, 'lost'],
    ['no_backup', other, 'no_backup'],
  ] as const)('new key, %s', (reason, marks, variant) => {
    expect(judge(record('new_key', reason), complete('ready', marks))).toEqual({
      kind: 'done',
      variant,
    });
  });

  it('no backup before, one now', () => {
    const before = { ...OLD, backupVersion: null };
    expect(variantOf(record('new_key', 'no_backup', before), AFTER.new_key)).toBe('no_backup');
    expect(
      variantOf(record('new_key', 'lost', before), { ...AFTER.new_key, backupVersion: null }),
    ).toBe('no_backup');
  });

  it.each([
    ['setup', 'setup'],
    ['start_again', 'start_again'],
  ] as const)('%s', (path, variant) => {
    expect(judge(record(path), complete('ready', AFTER[path]))).toEqual({ kind: 'done', variant });
  });

  it('without a record it was a setup', () => {
    expect(variantOf(null, AFTER.setup)).toBe('setup');
  });
});
