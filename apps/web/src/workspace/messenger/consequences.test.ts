import type { RealState } from '@dayflow/messenger';
import { describe, expect, it } from 'vitest';
import { type ConsequenceFacts, consequences, waitSays } from './consequences';

const MARKS = { storageKeyId: null, identityKey: null, backupVersion: null };
const COMPLETE: RealState = { kind: 'complete', thisDevice: 'lacks_keys', marks: MARKS };
const ROW_12: RealState = { kind: 'no_usable_setup', holdsKeys: false, marks: MARKS };
const HOLDS: RealState = { kind: 'no_usable_setup', holdsKeys: true, marks: MARKS };
const NO_ANSWER: RealState = { kind: 'no_answer' };
const NO_KEYS: RealState = { kind: 'no_keys' };

const facts = (more: Partial<ConsequenceFacts> = {}): ConsequenceFacts => ({
  used: false,
  origin: 'other',
  real: COMPLETE,
  oldStoreHere: false,
  refusedAfterI1: false,
  ...more,
});

describe('the table, first match wins', () => {
  it.each([
    // Already used.
    [{ used: true }, 'may_be_gone', 'this_try_changed_nothing', 'gone'],
    [{ used: true, real: null }, 'may_be_gone', 'this_try_changed_nothing', 'gone'],
    [{ used: true, real: NO_ANSWER }, 'may_be_gone', 'this_try_changed_nothing', 'gone'],
    [{ used: true, real: ROW_12 }, 'may_be_gone', 'this_try_changed_nothing', 'no_warning'],
    [{ used: true, real: NO_KEYS }, 'may_be_gone', 'this_try_changed_nothing', 'no_warning'],
    [
      { used: true, real: ROW_12, oldStoreHere: true },
      'may_be_gone',
      'this_try_changed_nothing',
      'may_be_gone',
    ],
    [
      { used: true, origin: 'I1', real: ROW_12, refusedAfterI1: true },
      'may_be_gone',
      'this_try_changed_nothing',
      'may_be_gone',
    ],
    // Nobody knows whether it was used.
    [{ used: 'unknown' }, 'say_nothing', 'this_try_changed_nothing', 'gone'],
    [{ used: 'unknown', real: HOLDS }, 'say_nothing', 'this_try_changed_nothing', 'no_warning'],
    [
      { used: 'unknown', oldStoreHere: true },
      'say_nothing',
      'this_try_changed_nothing',
      'may_be_gone',
    ],
    // Not used, and no key works.
    [{ real: ROW_12 }, 'wait_deletes_nothing', 'this_try_changed_nothing', 'gone'],
    [{ origin: 'A2' }, 'wait_deletes_nothing', 'this_try_changed_nothing', 'gone'],
    [
      { origin: 'I1', real: ROW_12 },
      'wait_deletes_nothing',
      'this_try_changed_nothing',
      'no_warning',
    ],
    [
      { origin: 'I1', real: null },
      'wait_deletes_nothing',
      'this_try_changed_nothing',
      'no_warning',
    ],
    [
      { origin: 'I1', real: ROW_12, refusedAfterI1: true },
      'wait_deletes_nothing',
      'this_try_changed_nothing',
      'may_be_gone',
    ],
    [
      { origin: 'A2', oldStoreHere: true },
      'wait_deletes_nothing',
      'this_try_changed_nothing',
      'may_be_gone',
    ],
    // Everything else.
    [{}, 'nothing_deleted', 'nothing_changed', 'gone'],
    [{ real: null }, 'nothing_deleted', 'nothing_changed', 'gone'],
    [{ oldStoreHere: true }, 'nothing_deleted', 'nothing_changed', 'may_be_gone'],
    // A complete setup appeared since I1 was shown: the full warning.
    [{ origin: 'I1' }, 'nothing_deleted', 'nothing_changed', 'gone'],
  ] as const)('%j says %s, %s, %s', (more, soFar, thisTry, afterThis) => {
    expect(consequences(facts(more))).toMatchObject({ soFar, thisTry, afterThis });
  });

  it.each([
    [{}, false, true, false],
    [{ real: null }, false, true, false],
    [{ real: ROW_12 }, true, false, false],
    [{ origin: 'I1', real: null }, true, false, false],
    [{ origin: 'A2' }, true, false, false],
    [{ used: true }, false, true, true],
    [{ used: 'unknown' }, false, true, true],
    // The complete setup may be the other person's.
    [{ used: true, origin: 'A2' }, true, false, false],
    [{ used: true, real: null }, false, false, false],
    [{ used: true, real: NO_ANSWER }, false, false, false],
    [{ used: 'unknown', real: ROW_12 }, true, false, false],
    [{ used: true, real: HOLDS }, false, false, false],
  ] as const)('%j: no key works %s, a key is offered %s', (more, noKeyWorks, offerKey, mention) => {
    expect(consequences(facts(more))).toMatchObject({
      noKeyWorks,
      offerKey,
      mentionCompleteSetup: mention,
    });
  });
});

describe('over every combination', () => {
  const all: ConsequenceFacts[] = [];
  for (const used of [true, false, 'unknown'] as const) {
    for (const origin of ['I1', 'A2', 'other'] as const) {
      for (const real of [null, COMPLETE, ROW_12, HOLDS, NO_ANSWER, NO_KEYS]) {
        for (const oldStoreHere of [true, false]) {
          for (const refusedAfterI1 of [true, false]) {
            all.push({ used, origin, real, oldStoreHere, refusedAfterI1 });
          }
        }
      }
    }
  }

  it('says "nothing was deleted" only if the wait was certainly not used', () => {
    for (const each of all) {
      const said = consequences(each);
      if (said.soFar === 'nothing_deleted' || said.thisTry === 'nothing_changed') {
        expect(each.used, JSON.stringify(each)).toBe(false);
      }
    }
  });

  it('never offers a key when none works', () => {
    for (const each of all) {
      const said = consequences(each);
      expect(said.noKeyWorks && said.offerKey, JSON.stringify(each)).toBe(false);
      if (said.mentionCompleteSetup) expect(said.offerKey).toBe(true);
    }
  });

  it('leaves the warning out only where no complete setup can be lost', () => {
    for (const each of all) {
      if (consequences(each).afterThis !== 'no_warning') continue;
      const isCertain = each.real?.kind === 'no_keys' || each.real?.kind === 'no_usable_setup';
      const isFirstSetup = each.origin === 'I1' && !each.refusedAfterI1 && each.used === false;
      expect(isCertain || isFirstSetup, JSON.stringify(each)).toBe(true);
      expect(each.real?.kind, JSON.stringify(each)).not.toBe('complete');
      expect(each.oldStoreHere || each.refusedAfterI1).toBe(false);
    }
  });
});

describe('waitSays', () => {
  it('a wait that was used says that the messages may be gone, and that it can be finished', () => {
    expect(waitSays({ used: true }, { soFar: 'nothing_deleted' })).toEqual({
      soFar: 'may_be_gone',
      finishes: true,
    });
  });

  it('a wait that was not used says what is true of the time before', () => {
    expect(waitSays({ used: false }, { soFar: 'wait_deletes_nothing' })).toEqual({
      soFar: 'wait_deletes_nothing',
      finishes: false,
    });
  });
});
