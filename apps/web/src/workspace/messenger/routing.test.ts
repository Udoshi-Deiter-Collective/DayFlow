import type { RealState } from '@dayflow/messenger';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type Resume, type RoutingFacts, type Screen, screenFor } from './routing';

const marks = { storageKeyId: 'key', identityKey: 'identity', backupVersion: '1' };
const complete = (
  thisDevice: Extract<RealState, { kind: 'complete' }>['thisDevice'],
): RealState => ({ kind: 'complete', thisDevice, marks });
const noSetup = (holdsKeys: boolean): RealState => ({ kind: 'no_usable_setup', holdsKeys, marks });
const NO_KEYS: RealState = { kind: 'no_keys' };
const NO_ANSWER: RealState = { kind: 'no_answer' };

/** A device in use. */
const READY: RoutingFacts = {
  offered: true,
  signIn: 'in',
  hasNote: true,
  localCopy: 'none',
  keptUntil: null,
  canRun: true,
  online: true,
  isLoaded: true,
  deletionScheduled: false,
  otherTab: false,
  mark: null,
  wait: null,
  hasRecord: false,
  resume: null,
  profile: 'allowed',
  real: complete('ready'),
  hasOtherConfirmedDevice: false,
  mismatch: false,
  storeWasCleared: false,
};
const at = (facts: Partial<RoutingFacts>): Screen => screenFor({ ...READY, ...facts });
const record = (
  path: Resume['path'],
  kind: Exclude<Resume['kind'], 'done'>,
): Partial<RoutingFacts> => ({ hasRecord: true, resume: { path, reason: null, kind } });
const wait = (
  state: 'waiting' | 'ready' | 'over',
  startedHere = true,
): Pick<RoutingFacts, 'wait'> => ({ wait: { state, startedHere } });

/** Facts that make a row match, and what it shows. In the order of UI-SPEC. */
const ROWS: readonly (readonly [string, Partial<RoutingFacts>, Screen])[] = [
  ['1', { offered: false }, { id: 'today' }],
  ['2', { signIn: 'ended', localCopy: 'kept' }, { id: 'G4', reason: 'kept' }],
  ['3', { canRun: false }, { id: 'G3' }],
  ['4', { online: false, isLoaded: false }, { id: 'G2' }],
  ['5', { deletionScheduled: true }, { id: 'G6' }],
  ['6', { otherTab: true }, { id: 'G5' }],
  ['7', { mark: { mustAnswer: true, answer: null } }, { id: 'A1' }],
  ['8', record('new_key', 'no_answer'), { id: 'K5' }],
  ['8a', { ...wait('waiting'), real: complete('lacks_keys') }, { id: 'W1', reason: 'waiting' }],
  ['9', { mark: { mustAnswer: false, answer: 'not_me' } }, { id: 'A2' }],
  ['10', { profile: 'none', real: null }, { id: 'T1' }],
  ['11', { profile: 'not_allowed', real: null }, { id: 'U1' }],
  ['12', { real: noSetup(false) }, { id: 'I1' }],
  ['13', { real: complete('other_identity') }, { id: 'R1', reason: 'set_up_again' }],
  ['14', { real: complete('lacks_keys') }, { id: 'R1', reason: 'new_device' }],
  ['15', { real: NO_KEYS }, { id: 'K1' }],
  ['16', {}, { id: 'D1' }],
];

describe('the table in UI-SPEC', () => {
  it.each(ROWS)('row %s', (_row, facts, screen) => {
    expect(at(facts)).toEqual(screen);
  });

  // 10 and 11, and 12 to 16, exclude each other: they are values of one fact.
  it.each(
    ROWS.slice(0, 10).map(([row, facts, screen], i) => {
      const [next, below] = ROWS[i + 1] ?? [];
      return [row, next, { ...below, ...facts }, screen] as const;
    }),
  )('row %s wins over row %s', (_row, _next, facts, screen) => {
    expect(at(facts)).toEqual(screen);
  });

  it('row 11 wins over every row that needs the package', () => {
    for (const real of [noSetup(false), complete('other_identity'), NO_KEYS, READY.real]) {
      expect(at({ profile: 'not_allowed', real })).toEqual({ id: 'U1' });
    }
  });
});

describe('row 1', () => {
  it('shows the text of today whatever else is true, while the messenger is not offered', () => {
    const everything = Object.assign({}, ...ROWS.slice(1).map(([, facts]) => facts));
    expect(at({ ...everything, offered: false })).toEqual({ id: 'today' });
  });

  it('shows it after a chosen sign-out, and to someone who never used messages here', () => {
    expect(at({ signIn: 'out', offered: 'unknown' })).toEqual({ id: 'today' });
    for (const signIn of ['ended', 'unknown'] as const) {
      expect(at({ signIn, hasNote: false, offered: 'unknown' })).toEqual({ id: 'today' });
    }
  });
});

describe('row 2', () => {
  const gone = { offered: 'unknown', profile: 'unknown', real: null } as const;
  it.each(['deleted', 'kept'] as const)('has its own text for a copy that is %s', (localCopy) => {
    expect(at({ ...gone, signIn: 'ended', localCopy })).toEqual({ id: 'G4', reason: localCopy });
  });

  it('needs more than the end of the sign-in', () => {
    for (const localCopy of ['none', 'unknown'] as const) {
      expect(at({ ...gone, signIn: 'ended', localCopy })).toEqual({ id: 'U1' });
    }
  });

  it('does not apply when the refresh got no answer', () => {
    for (const localCopy of ['kept', 'deleted', 'none', 'unknown'] as const) {
      expect(at({ ...gone, signIn: 'unknown', localCopy })).toEqual({ id: 'U1' });
    }
  });
});

describe('row 4', () => {
  it('leaves loaded messages on the screen when the connection is lost', () => {
    expect(at({ online: false })).toEqual({ id: 'D1' });
  });
});

describe('row 8, the result record', () => {
  const firstKey = (notice: 'setup_unfinished' | 'key_change_undone' | 'key_change_unfinished') =>
    ({ id: 'K1', notice }) as const;
  const L2 = { id: 'L2', notice: 'start_again_undone' } as const;
  const lacking = { real: complete('lacks_keys') };
  const next = { id: 'R1', reason: 'new_device' } as const;

  it.each<readonly [Resume['path'], Exclude<Resume['kind'], 'done'>, Screen]>([
    ['setup', 'unchanged', firstKey('setup_unfinished')],
    ['new_key', 'unchanged', firstKey('key_change_undone')],
    ['start_again', 'unchanged', L2],
    ['setup', 'obsolete', next],
    ['new_key', 'obsolete', next],
    ['start_again', 'obsolete', next],
    ['setup', 'finish', firstKey('setup_unfinished')],
    ['new_key', 'finish', firstKey('key_change_unfinished')],
    ['start_again', 'finish', firstKey('key_change_unfinished')],
    ['setup', 'needs_reset', { id: 'I1' }],
    ['new_key', 'needs_reset', next],
    ['start_again', 'needs_reset', { id: 'I1' }],
    ['setup', 'no_answer', { id: 'U1' }],
    ['new_key', 'no_answer', { id: 'K5' }],
    ['start_again', 'no_answer', { id: 'K6' }],
  ])('%s, %s', (path, kind, screen) => {
    expect(at({ ...lacking, ...record(path, kind) })).toEqual(screen);
  });

  it.each(['setup', 'lost', 'seen', 'no_backup', 'start_again'] as const)('done: %s', (variant) => {
    const resume: Resume = { path: 'new_key', reason: null, kind: 'done', variant };
    expect(at({ hasRecord: true, resume })).toEqual({ id: 'K4', reason: variant });
  });

  it('loads the package first', () => {
    expect(at({ hasRecord: true, real: null })).toEqual({ id: 'load' });
  });

  it('comes before the wait, which takes the place of L2 and I1 while it runs', () => {
    for (const startedHere of [true, false]) {
      for (const state of ['waiting', 'ready'] as const) {
        const running = { ...lacking, ...wait(state, startedHere) };
        expect(at({ ...running, ...record('start_again', 'unchanged') })).toEqual({
          id: 'W1',
          reason: state,
          notice: 'start_again_undone',
        });
        expect(at({ ...running, ...record('start_again', 'needs_reset') })).toEqual({
          id: 'W1',
          reason: state,
        });
        expect(at({ ...running, ...record('setup', 'unchanged') })).toEqual(
          firstKey('setup_unfinished'),
        );
      }
      const over = { ...lacking, ...wait('over', startedHere) };
      expect(at({ ...over, ...record('start_again', 'unchanged') })).toEqual(L2);
    }
  });

  it('opens neither L2 nor I1 while nobody knows whether a wait runs', () => {
    const unknown = { wait: 'unknown' } as const;
    expect(at({ ...unknown, ...record('start_again', 'unchanged') })).toEqual({ id: 'K6' });
    expect(at({ ...unknown, ...record('start_again', 'needs_reset') })).toEqual({ id: 'K6' });
    expect(at({ ...unknown, ...record('setup', 'needs_reset') })).toEqual({ id: 'U1' });
  });
});

describe('row 8a, the wait', () => {
  const lacks = { real: complete('lacks_keys') };
  it.each(['waiting', 'ready', 'over'] as const)('%s', (state) => {
    expect(at({ ...lacks, ...wait(state) })).toEqual({ id: 'W1', reason: state });
    // On another device the key may be at hand.
    expect(at({ ...lacks, ...wait(state, false) })).toEqual({ id: 'R1', reason: 'new_device' });
    // This device can do without starting again.
    expect(at(wait(state))).toEqual({ id: 'D1' });
    expect(at(wait(state, false))).toEqual({ id: 'D1' });
  });

  it('takes the place of I1 while it runs, whoever started it', () => {
    const interrupted = { real: noSetup(false) };
    for (const state of ['waiting', 'ready'] as const) {
      expect(at({ ...interrupted, ...wait(state, false) })).toEqual({ id: 'W1', reason: state });
    }
    expect(at({ ...interrupted, ...wait('over', false) })).toEqual({ id: 'I1' });
  });

  it('unknown is U1 for a device without its keys, and changes nothing for one with them', () => {
    for (const real of [complete('lacks_keys'), noSetup(false), NO_KEYS]) {
      expect(at({ real, wait: 'unknown' })).toEqual({ id: 'U1' });
    }
    expect(at({ wait: 'unknown' })).toEqual({ id: 'D1' });
  });

  it('is U1 when the real state cannot be found out', () => {
    expect(at({ ...wait('ready'), real: NO_ANSWER })).toEqual({ id: 'U1' });
  });

  it('loads the package only for someone who may use messages', () => {
    expect(at({ ...wait('ready'), real: null })).toEqual({ id: 'load' });
    for (const profile of ['not_allowed', 'unknown'] as const) {
      expect(at({ ...wait('ready'), real: null, profile })).toEqual({ id: 'U1' });
    }
  });
});

describe('the paper walk', () => {
  const cold = { real: null, isLoaded: false };
  const newDevice = { id: 'R1', reason: 'new_device' } as const;
  it.each<readonly [string, Partial<RoutingFacts>, Screen]>([
    ['first use', { ...cold, hasNote: false, profile: 'none' }, { id: 'T1' }],
    ['stopped after the age group', { real: NO_KEYS }, { id: 'K1' }],
    ['before the package has looked', cold, { id: 'load' }],
    ['a new device', { real: complete('lacks_keys') }, newDevice],
    [
      'the same account after an unclear end',
      { real: complete('lacks_keys'), mismatch: true, storeWasCleared: true },
      { id: 'R1', reason: 'mismatch' },
    ],
    [
      'the browser cleared its data',
      { real: complete('lacks_keys'), storeWasCleared: true },
      { id: 'R1', reason: 'store_cleared' },
    ],
    // `localCopy` speaks of the account before.
    ['another person, first use', { ...cold, profile: 'none', localCopy: 'deleted' }, { id: 'T1' }],
    [
      'another person who has messages',
      { real: complete('lacks_keys'), localCopy: 'deleted' },
      newDevice,
    ],
    ['signature missing', { real: complete('unsigned') }, { id: 'D1', reason: 'unsigned' }],
    ['no recovery key', { real: noSetup(true) }, { id: 'D1', reason: 'no_recovery_key' }],
    ['no recovery key and no answer', { real: NO_ANSWER }, { id: 'U1' }],
    [
      'started again elsewhere, answered yes',
      { mark: { mustAnswer: false, answer: 'me' }, real: complete('other_identity') },
      { id: 'R1', reason: 'set_up_again' },
    ],
    [
      'started again elsewhere, not answered, with an old record',
      { mark: { mustAnswer: true, answer: null }, ...record('setup', 'obsolete') },
      { id: 'A1' },
    ],
    [
      'no key works, but another device exists',
      { real: noSetup(false), hasOtherConfirmedDevice: true },
      { id: 'L1', reason: 'no_key_works' },
    ],
    [
      'nobody knows whether another device exists',
      { real: noSetup(false), hasOtherConfirmedDevice: 'unknown' },
      { id: 'U1' },
    ],
    [
      'a wait, and the deletion of the account',
      { ...wait('waiting'), deletionScheduled: true },
      { id: 'G6' },
    ],
  ])('%s', (_case, facts, screen) => {
    expect(at(facts)).toEqual(screen);
  });
});

describe('every combination', () => {
  const real = fc.constantFrom<RealState | null>(
    null,
    NO_ANSWER,
    NO_KEYS,
    noSetup(true),
    noSetup(false),
    ...(['ready', 'unsigned', 'lacks_keys', 'other_identity'] as const).map(complete),
  );
  const resume = fc.constantFrom<Resume | null>(
    null,
    ...(['setup', 'new_key', 'start_again'] as const).flatMap((path): Resume[] => [
      { path, reason: null, kind: 'done', variant: 'setup' },
      ...(['unchanged', 'finish', 'needs_reset', 'obsolete', 'no_answer'] as const).map((kind) => ({
        path,
        reason: null,
        kind,
      })),
    ]),
  );
  const facts: fc.Arbitrary<RoutingFacts> = fc.record({
    offered: fc.constantFrom(true, false, 'unknown' as const),
    signIn: fc.constantFrom('in', 'ended', 'unknown', 'out'),
    hasNote: fc.boolean(),
    localCopy: fc.constantFrom('kept', 'deleted', 'none', 'unknown'),
    keptUntil: fc.constant(null),
    canRun: fc.boolean(),
    online: fc.boolean(),
    isLoaded: fc.boolean(),
    deletionScheduled: fc.boolean(),
    otherTab: fc.boolean(),
    mark: fc.option(
      fc.record({
        mustAnswer: fc.boolean(),
        answer: fc.constantFrom('me' as const, 'not_me' as const, null),
      }),
    ),
    wait: fc.oneof(
      fc.constantFrom('unknown' as const, null),
      fc.record({
        state: fc.constantFrom('waiting' as const, 'ready' as const, 'over' as const),
        startedHere: fc.boolean(),
      }),
    ),
    hasRecord: fc.boolean(),
    resume,
    profile: fc.constantFrom('none', 'allowed', 'not_allowed', 'unknown'),
    real,
    hasOtherConfirmedDevice: fc.constantFrom(true, false, 'unknown' as const),
    mismatch: fc.boolean(),
    storeWasCleared: fc.boolean(),
  });
  /** Half of all runs would end at rows 1 to 6. */
  const past = facts.map((f) => ({
    ...f,
    offered: f.offered || ('unknown' as const),
    hasNote: true,
    canRun: true,
    online: true,
    deletionScheduled: false,
    otherTab: false,
  }));
  const runs = { numRuns: 5_000 };

  it('gives a screen', () => {
    fc.assert(
      fc.property(fc.oneof(facts, past), (f) => {
        expect(screenFor(f).id).toMatch(/^(today|load|[A-Z]\d)$/);
      }),
      runs,
    );
  });

  it('loads only while the package has not answered', () => {
    fc.assert(
      fc.property(past, (f) => {
        if (f.real !== null && (f.resume !== null || !f.hasRecord)) {
          expect(screenFor(f).id).not.toBe('load');
        }
      }),
      runs,
    );
  });

  it('never opens a beginning or an end on something unknown', () => {
    fc.assert(
      fc.property(past, (f) => {
        if ([f.offered, f.signIn, f.profile].includes('unknown')) {
          expect(['T1', 'K1', 'I1', 'L2']).not.toContain(screenFor(f).id);
        }
        if (f.wait === 'unknown') expect(['I1', 'L2']).not.toContain(screenFor(f).id);
      }),
      runs,
    );
  });
});
