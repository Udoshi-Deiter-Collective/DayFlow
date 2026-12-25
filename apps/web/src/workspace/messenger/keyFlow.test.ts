import type { PathResult } from '@dayflow/messenger';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  type Checked,
  isFirstSetup,
  type KeyEvent,
  type KeyFlowPath,
  type KeyNotice,
  type KeyScreen,
  type KeyState,
  keyFlow,
  oldKeyWorks,
  startKeyFlow,
  visibleScreen,
} from './keyFlow';

const SETUP: KeyFlowPath = { kind: 'setup' };
const FINISH: KeyFlowPath = { kind: 'finish' };
const NEW_KEY: KeyFlowPath = { kind: 'new_key', reason: 'lost' };
const SEEN: KeyFlowPath = { kind: 'new_key', reason: 'seen' };
const FROM_L2: KeyFlowPath = { kind: 'start_again', origin: 'L2', waitUntil: null };
const FROM_W1: KeyFlowPath = { kind: 'start_again', origin: 'W1', waitUntil: '2026-12-31T14:10Z' };
const FROM_I1: KeyFlowPath = { kind: 'start_again', origin: 'I1', waitUntil: null };

type Simple = Exclude<KeyEvent['type'], 'step' | 'finished' | 'checked'>;
const run = (state: KeyState, ...events: readonly (KeyEvent | Simple)[]): KeyState =>
  events.reduce<KeyState>((s, e) => keyFlow(s, typeof e === 'string' ? { type: e } : e), state);
const finished = (result: PathResult): KeyEvent => ({ type: 'finished', result });
const checked = (found: Checked): KeyEvent => ({ type: 'checked', found });
const UNCERTAIN = finished({ kind: 'uncertain' });
const DONE = finished({ kind: 'done', variant: 'setup', rescue: 'nothing_to_do' });

/** Until the work runs. */
const working = (path: KeyFlowPath, notice: KeyNotice | null = null): KeyState => {
  const confirmed = run(startKeyFlow(path, notice), 'saved', 'confirmed');
  return path.kind === 'start_again' ? run(confirmed, 'identity_confirmed') : confirmed;
};

describe('K1, K2 and X1', () => {
  it('leads through saving and confirming to the work', () => {
    const k1 = startKeyFlow(SETUP);
    expect(k1.screen).toBe('K1');
    expect(run(k1, 'saved').screen).toBe('K2');
    expect(run(k1, 'saved', 'show_again')).toEqual(k1);
    expect(run(k1, 'saved', 'confirmed').screen).toBe('K3');
    // Nothing starts without the confirmation.
    expect(run(k1, 'confirmed', 'identity_confirmed', DONE)).toEqual(k1);
  });

  it.each([FROM_L2, FROM_W1, FROM_I1])(
    'asks for the identity first when starting again: %j',
    (path) => {
      const confirmed = run(startKeyFlow(path), 'saved', 'confirmed');
      expect(confirmed.exit).toEqual({ to: 'P1' });
      expect(run(confirmed, 'identity_confirmed')).toMatchObject({ screen: 'K3', exit: null });
    },
  );

  it.each([
    ['K1', []],
    ['K2', ['saved']],
  ] as const)('closing %s asks first', (screen, before) => {
    const state = run(startKeyFlow(SETUP), ...before);
    const asked = run(state, 'close');
    expect(asked.screen).toBe('X1');
    expect(run(asked, 'keep_going').screen).toBe(screen);
    for (const stop of ['stop', 'close'] as const) {
      expect(run(asked, stop)).toMatchObject({ screen: 'left', exit: { to: 'closed' } });
    }
  });

  it('counts steps and praises the old key only where that is true', () => {
    expect(isFirstSetup(startKeyFlow(SETUP))).toBe(true);
    expect(isFirstSetup(startKeyFlow(SETUP, 'setup_unfinished'))).toBe(false);
    expect([NEW_KEY, FINISH, FROM_L2].map((p) => isFirstSetup(startKeyFlow(p)))).toEqual([
      false,
      false,
      false,
    ]);
    expect(oldKeyWorks(startKeyFlow(NEW_KEY))).toBe(true);
    expect(oldKeyWorks(startKeyFlow(NEW_KEY, 'key_change_undone'))).toBe(true);
    expect(oldKeyWorks(startKeyFlow(NEW_KEY, 'key_change_unfinished'))).toBe(false);
    expect(oldKeyWorks(startKeyFlow(SETUP))).toBe(false);
  });
});

describe('K3', () => {
  it('goes on after the dialog was closed, and ends on K4', () => {
    const state = run(working(SETUP), { type: 'step', step: 2 }, 'close');
    expect(state).toMatchObject({ screen: 'K3', step: 2 });
    expect(run(state, DONE)).toMatchObject({
      screen: 'K4',
      isConfirmed: false,
      done: { variant: 'setup', someLost: false },
    });
  });

  it('shows what was really done, and what was lost', () => {
    const result = finished({ kind: 'done', variant: 'no_backup', rescue: 'some_lost' });
    expect(run(working(NEW_KEY), result).done).toEqual({ variant: 'no_backup', someLost: true });
  });

  it.each([
    [false, 'nothing_changed'],
    [true, 'backup_kept'],
  ] as const)('leads to N1 if the conditions changed, half done: %s', (halfDone, notice) => {
    const result = { kind: 'conditions_changed', reason: 'backup_unfinished', halfDone } as const;
    expect(run(working(SEEN), finished(result)).exit).toEqual({
      to: 'N1',
      notice,
      reason: 'backup_unfinished',
    });
  });

  it.each([
    [SETUP, 'checking', null],
    [NEW_KEY, 'checking', null],
    // Another recovery key works already.
    [FINISH, 'left', { to: 'route' }],
    [FROM_L2, 'left', { to: 'L2', notice: 'start_again_undone' }],
    [FROM_W1, 'left', { to: 'W1', notice: 'start_again_undone' }],
    [FROM_I1, 'I1', null],
  ] as const)('after a refusal of %j: %s', (path, screen, exit) => {
    expect(run(working(path), finished({ kind: 'refused' }))).toMatchObject({ screen, exit });
  });
  it('says on I1 that it did not go through', () => {
    const { notice } = run(working(FROM_I1), finished({ kind: 'refused' }));
    expect(notice).toBe('set_up_again_refused');
  });
});

describe('what really happened', () => {
  const ROUTE = { to: 'route' };
  const rows: readonly (readonly [
    KeyFlowPath,
    Checked,
    KeyScreen,
    { readonly notice?: KeyNotice | null; readonly exit?: unknown; readonly path?: KeyFlowPath },
  ])[] = [
    [SETUP, 'unchanged', 'K1', { notice: 'setup_unfinished', path: SETUP }],
    [SETUP, 'finish', 'K3', { path: FINISH }],
    [SETUP, 'needs_reset', 'I1', { notice: null }],
    [SETUP, 'obsolete', 'left', { exit: ROUTE }],
    [SETUP, 'no_answer', 'U1', {}],
    [FINISH, 'unchanged', 'K1', { notice: 'setup_unfinished', path: SETUP }],
    [FINISH, 'no_answer', 'U1', {}],
    [NEW_KEY, 'unchanged', 'K1', { notice: 'key_change_undone', path: NEW_KEY }],
    [NEW_KEY, 'finish', 'K3', { path: NEW_KEY }],
    [NEW_KEY, 'needs_reset', 'left', { exit: ROUTE }],
    [NEW_KEY, 'obsolete', 'left', { exit: ROUTE }],
    [NEW_KEY, 'no_answer', 'K5', {}],
    [FROM_L2, 'unchanged', 'left', { exit: { to: 'L2', notice: 'start_again_undone' } }],
    [FROM_W1, 'unchanged', 'left', { exit: { to: 'W1', notice: 'start_again_undone' } }],
    [FROM_L2, 'finish', 'K3', { path: FROM_L2 }],
    [FROM_L2, 'needs_reset', 'I1', { notice: null }],
    [FROM_L2, 'obsolete', 'left', { exit: ROUTE }],
    [FROM_L2, 'no_answer', 'K6', {}],
  ];
  it.each(rows)('%j, found %s: %s', (path, found, screen, more) => {
    const state = run(working(path), UNCERTAIN);
    expect(visibleScreen(state)).toBe('K3');
    expect(run(state, checked(found))).toMatchObject({ screen, ...more });
  });

  it('finds it done', () => {
    const done = { variant: 'start_again', someLost: false } as const;
    expect(run(working(FROM_L2), UNCERTAIN, checked({ done }))).toMatchObject({
      screen: 'K4',
      done,
    });
  });

  it.each([
    [SETUP, 'U1'],
    [NEW_KEY, 'K5'],
    [FROM_L2, 'K6'],
  ] as const)('goes on by itself once, then leaves it to the person: %j', (path, screen) => {
    const again = run(working(path), UNCERTAIN, checked('finish'), UNCERTAIN, checked('finish'));
    expect(again).toMatchObject({ screen, isConfirmed: true });
    const asked = run(again, 'check_again');
    expect(visibleScreen(asked)).toBe(screen);
    expect(run(asked, checked('finish')).screen).toBe('K3');
    expect(run(asked, checked('no_answer'))).toMatchObject({ screen, isStillUnclear: true });
  });

  it('"Try again" goes on with the key that the person has saved', () => {
    const state = run(working(SETUP), UNCERTAIN, checked('no_answer'), 'check_again');
    expect(run(state, checked('unchanged'))).toMatchObject({ screen: 'K3', path: SETUP });
  });

  it('makes a new key once the earlier one has left the memory', () => {
    const state = { ...run(working(NEW_KEY), UNCERTAIN), isConfirmed: false };
    expect(run(state, checked('finish'))).toMatchObject({
      screen: 'K1',
      notice: 'key_change_unfinished',
    });
    const setup = { ...run(working(SETUP), UNCERTAIN), isConfirmed: false };
    expect(run(setup, checked('finish'))).toMatchObject({
      screen: 'K1',
      path: FINISH,
      notice: 'setup_unfinished',
    });
  });

  it('stays unclear when the dialog is closed', () => {
    for (const path of [NEW_KEY, FROM_L2, SETUP]) {
      const state = run(working(path), UNCERTAIN, checked('no_answer'));
      expect(run(state, 'close')).toBe(state);
    }
  });
});

it('leaves K4 and I1 by their buttons', () => {
  const k4 = run(working(SETUP), DONE);
  expect(run(k4, 'done').exit).toEqual({ to: 'closed' });
  expect(run(k4, 'close').exit).toEqual({ to: 'closed' });
  expect(run(k4, 'devices').exit).toEqual({ to: 'D1' });
  const i1 = run(working(SETUP), UNCERTAIN, checked('needs_reset'));
  expect(run(i1, 'close').exit).toEqual({ to: 'closed' });
  expect(run(i1, 'set_up_again')).toMatchObject({ screen: 'K1', path: FROM_I1 });
});

it('ignores what does not belong to the screen', () => {
  const k1 = startKeyFlow(SETUP);
  const events: readonly (KeyEvent | Simple)[] = [
    'show_again',
    'keep_going',
    'stop',
    'check_again',
    'done',
    'devices',
    'set_up_again',
    { type: 'step', step: 3 },
    checked('finish'),
  ];
  for (const event of events) expect(run(k1, event)).toBe(k1);
  expect(run(working(SETUP), 'saved').screen).toBe('K3');
});

it('has no event with free text, so that no part of a key can get in', () => {
  type Texts<T> = T extends string ? (string extends T ? T : never) : never;
  type Values = { [E in KeyEvent as E['type']]: E[keyof E] }[KeyEvent['type']];
  expectTypeOf<Texts<Values>>().toBeNever();
});
