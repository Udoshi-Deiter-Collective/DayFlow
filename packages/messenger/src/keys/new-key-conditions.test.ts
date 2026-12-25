import { describe, expect, it } from 'vitest';
import { type NewKeyFacts, newKeyConditions } from './new-key-conditions.js';

const ALL: NewKeyFacts = {
  hasAnswer: true,
  isSigned: true,
  holdsIdentity: true,
  backup: 'held',
  hasAllOfBackup: true,
  backupState: 'complete',
};

describe('newKeyConditions', () => {
  it('opens both ways when everything holds', () => {
    expect(newKeyConditions(ALL)).toEqual({ lost: null, seen: null, hasBackup: true });
  });

  it.each([
    ['no answer', { hasAnswer: false }, 'offline'],
    ['this device is not signed', { isSigned: false }, 'unconfirmed'],
    ['an identity key is missing', { holdsIdentity: false }, 'keys_missing'],
    ['the key of the backup is missing', { backup: 'not_held' }, 'keys_missing'],
  ] as const)('%s: neither way', (_name, change, obstacle) => {
    const conditions = newKeyConditions({ ...ALL, ...change });
    expect(conditions.lost).toBe(obstacle);
    expect(conditions.seen).toBe(obstacle);
  });

  it.each([
    ['not everything was restored', { hasAllOfBackup: false }, 'not_restored'],
    ['the backup is running', { backupState: 'running' }, 'backup_unfinished'],
    ['the backup is paused', { backupState: 'paused' }, 'backup_unfinished'],
    ['the backup is unknown', { backupState: 'unknown' }, 'backup_unfinished'],
  ] as const)('%s: "lost" only', (_name, change, obstacle) => {
    expect(newKeyConditions({ ...ALL, ...change })).toEqual({
      lost: null,
      seen: obstacle,
      hasBackup: true,
    });
  });

  it('names the obstacles in the order of the table', () => {
    const nothing: NewKeyFacts = {
      ...{ hasAnswer: true, isSigned: false, holdsIdentity: false },
      ...{ backup: 'not_held', hasAllOfBackup: false, backupState: 'paused' },
    };
    const steps: readonly Partial<NewKeyFacts>[] = [
      {},
      { isSigned: true },
      { holdsIdentity: true },
      { backup: 'held' },
      { hasAllOfBackup: true },
      { backupState: 'complete' },
    ];
    let facts = nothing;
    const seen = steps.map((step) => {
      facts = { ...facts, ...step };
      return newKeyConditions(facts).seen;
    });
    expect(seen).toEqual([
      'unconfirmed',
      'keys_missing',
      'keys_missing',
      'not_restored',
      'backup_unfinished',
      null,
    ]);
    expect(newKeyConditions({ ...nothing, hasAnswer: false }).seen).toBe('offline');
  });

  it('without a backup only the device and its identity count', () => {
    const facts: NewKeyFacts = {
      ...ALL,
      backup: 'none',
      hasAllOfBackup: false,
      backupState: 'none',
    };
    expect(newKeyConditions(facts)).toEqual({ lost: null, seen: null, hasBackup: false });
    expect(newKeyConditions({ ...facts, isSigned: false })).toEqual({
      lost: 'unconfirmed',
      seen: 'unconfirmed',
      hasBackup: false,
    });
  });

  it('knows of no backup without an answer', () => {
    expect(newKeyConditions({ ...ALL, hasAnswer: false }).hasBackup).toBe(false);
  });
});
