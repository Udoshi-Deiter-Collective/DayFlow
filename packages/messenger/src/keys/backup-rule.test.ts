import { describe, expect, it } from 'vitest';
import { type BackupSituation, decideBackup } from './backup-rule.js';

const situation = (over: Partial<BackupSituation>): BackupSituation => ({
  path: { kind: 'setup' },
  onServer: { version: '2', count: 7 },
  holdsItsKey: false,
  versionBefore: '1',
  ...over,
});
const seen = (mayReplace: boolean): BackupSituation['path'] => ({
  ...{ kind: 'new_key', reason: 'seen', mayReplace },
});

describe('the backup when a path is finished', () => {
  it.each<[string, Partial<BackupSituation>, string]>([
    ['none', { onServer: null }, 'replace'],
    ['an empty one without a key', { onServer: { version: '2', count: 0 } }, 'replace'],
    ['one that this device has the key for', { holdsItsKey: true }, 'keep'],
    ['seen, still the old one', { path: seen(true), versionBefore: '2' }, 'replace'],
    ['seen, but the conditions fail', { path: seen(false), versionBefore: '2' }, 'stop'],
    [
      'starting again, still the old one',
      { path: { kind: 'start_again' }, versionBefore: '2' },
      'replace',
    ],
    ['any other', {}, 'stop'],
    ['starting again, another one', { path: { kind: 'start_again' } }, 'stop'],
    [
      'no backup before, and one has appeared',
      { path: { kind: 'new_key', reason: 'no_backup', mayReplace: true }, versionBefore: null },
      'stop',
    ],
    [
      'lost',
      {
        path: { kind: 'new_key', reason: 'lost', mayReplace: false },
        versionBefore: '2',
        holdsItsKey: true,
      },
      'keep',
    ],
  ])('%s', (_name, over, decision) => {
    expect(decideBackup(situation(over))).toBe(decision);
  });

  it('"seen" and starting again go before the key that is held and before the empty one', () => {
    const old = { versionBefore: '2', holdsItsKey: true };
    expect(decideBackup(situation({ ...old, path: seen(true) }))).toBe('replace');
    expect(decideBackup(situation({ ...old, path: seen(false) }))).toBe('stop');
    expect(decideBackup(situation({ ...old, path: { kind: 'start_again' } }))).toBe('replace');
    const empty = { ...old, onServer: { version: '2', count: 0 } };
    expect(decideBackup(situation({ ...empty, path: seen(false) }))).toBe('stop');
  });
});
