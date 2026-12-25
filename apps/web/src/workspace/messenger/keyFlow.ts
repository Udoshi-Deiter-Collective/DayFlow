import type { NewKeyObstacle, NewKeyReason, PathResult, PathVariant } from '@dayflow/messenger';
import type { ScreenNotice } from './routing';

/**
 * The course of the key screens K1 to K6, X1 and I1: the state tables of 03-UI-SPEC as code. No
 * React, no clock, and never a part of the recovery key.
 */

export type KeyFlowPath =
  /** `finish`: goes on with a first setup whose keys exist already. */
  | { readonly kind: 'setup' | 'finish' }
  | { readonly kind: 'new_key'; readonly reason: NewKeyReason }
  | {
      readonly kind: 'start_again';
      /** Where it began. `I1`: nothing can be lost any more. */
      readonly origin: 'L2' | 'W1' | 'I1';
      /** The relay's time, if a wait was needed for it. */
      readonly waitUntil: string | null;
      /** What X1 may say about the time before (`consequences`). Missing: nothing was deleted. */
      readonly soFar?: 'nothing_deleted' | 'wait_deletes_nothing' | 'may_be_gone' | 'say_nothing';
    };

export type KeyNotice =
  | ScreenNotice
  /** For N1. */
  | 'nothing_changed'
  | 'backup_kept'
  /** For I1. */
  | 'set_up_again_refused';

export type KeyScreen =
  'K1' | 'K2' | 'X1' | 'K3' | 'K4' | 'K5' | 'K6' | 'I1' | 'U1' | 'checking' | 'left';

/** Where the person goes from here. `route`: the table "Which screen opens" decides. */
export type KeyExit =
  | { readonly to: 'closed' | 'route' | 'D1' | 'P1' }
  | { readonly to: 'L2' | 'W1'; readonly notice: KeyNotice }
  | { readonly to: 'N1'; readonly notice: KeyNotice; readonly reason: NewKeyObstacle };

/** What a look at the server found, by the table "Real state found". */
export type Checked =
  'unchanged' | 'finish' | 'needs_reset' | 'obsolete' | 'no_answer' | { readonly done: Done };

export interface Done {
  readonly variant: PathVariant;
  readonly someLost: boolean;
}

export interface KeyState {
  readonly screen: KeyScreen;
  readonly path: KeyFlowPath;
  readonly notice: KeyNotice | null;
  /** Where "Keep going" on X1 leads. */
  readonly before: 'K1' | 'K2';
  readonly step: 1 | 2 | 3;
  /** The confirmed key is still in memory, so that an interrupted path can be finished with it. */
  readonly isConfirmed: boolean;
  /** The path went on by itself once since the person last pressed a button. */
  readonly wentOn: boolean;
  /** "Check again" or "Try again" got no answer. */
  readonly isStillUnclear: boolean;
  readonly done: Done | null;
  readonly exit: KeyExit | null;
}

/** Of the key, only that it was confirmed. */
export type KeyEvent =
  | {
      readonly type:
        | 'saved'
        | 'show_again'
        | 'confirmed'
        | 'close'
        | 'keep_going'
        | 'stop'
        | 'check_again'
        | 'done'
        | 'devices'
        | 'identity_confirmed'
        | 'set_up_again';
    }
  | { readonly type: 'step'; readonly step: 1 | 2 | 3 }
  | { readonly type: 'finished'; readonly result: PathResult }
  | { readonly type: 'checked'; readonly found: Checked };

export const startKeyFlow = (path: KeyFlowPath, notice: KeyNotice | null = null): KeyState => ({
  screen: 'K1',
  path,
  notice,
  before: 'K1',
  step: 1,
  isConfirmed: false,
  wentOn: false,
  isStillUnclear: false,
  done: null,
  exit: null,
});

export const isFirstSetup = ({ path, notice }: KeyState): boolean =>
  path.kind === 'setup' && notice === null;
/** The sentence about the old key is true only then. */
export const oldKeyWorks = ({ path, notice }: KeyState): boolean =>
  path.kind === 'new_key' && notice !== 'key_change_unfinished';
/** No recovery key works at the moment, so stopping has a price. */
export const isUnfinished = ({ notice }: KeyState): boolean =>
  notice === 'setup_unfinished' || notice === 'key_change_unfinished';

const leave = (state: KeyState, exit: KeyExit): KeyState => ({
  ...state,
  screen: 'left',
  isConfirmed: false,
  exit,
});
const work = (state: KeyState): KeyState => ({
  ...state,
  screen: 'K3',
  step: 1,
  isStillUnclear: false,
});

/** U1 says that nothing was deleted, so it stands only where that is certain. */
const UNCLEAR_SCREENS = {
  setup: 'U1',
  finish: 'U1',
  new_key: 'K5',
  start_again: 'K6',
} as const satisfies Record<KeyFlowPath['kind'], KeyScreen>;
const unclear = (state: KeyState, isStillUnclear: boolean): KeyState => {
  return { ...state, screen: UNCLEAR_SCREENS[state.path.kind], isStillUnclear, wentOn: false };
};
const interrupted = (state: KeyState): KeyState => leave(state, { to: 'route' });
/** An interrupted first setup, or one that has to begin anew. */
const showI1 = (notice: KeyNotice | null): KeyState => ({
  ...startKeyFlow({ kind: 'start_again', origin: 'I1', waitUntil: null }, notice),
  screen: 'I1',
});

const nothingChanged = (state: KeyState): KeyState => {
  const { path } = state;
  switch (path.kind) {
    case 'setup':
    case 'finish':
      // After "Try again", the person's saved key is the one that will work.
      return state.isStillUnclear && state.isConfirmed
        ? { ...work(state), path: { kind: 'setup' }, wentOn: true }
        : startKeyFlow({ kind: 'setup' }, 'setup_unfinished');
    case 'new_key':
      return startKeyFlow(path, 'key_change_undone');
    case 'start_again':
      return path.origin === 'I1'
        ? showI1('set_up_again_refused')
        : leave(state, { to: path.origin, notice: 'start_again_undone' });
  }
};

const halfDone = (state: KeyState): KeyState => {
  const isSetup = state.path.kind === 'setup' || state.path.kind === 'finish';
  const path: KeyFlowPath = isSetup ? { kind: 'finish' } : state.path;
  if (!state.isConfirmed) {
    return startKeyFlow(path, isSetup ? 'setup_unfinished' : 'key_change_unfinished');
  }
  // Once by itself. If that does not help either, the person decides when to try again.
  return state.wentOn ? unclear(state, false) : { ...work(state), path, wentOn: true };
};

const checked = (state: KeyState, found: Checked): KeyState => {
  if (typeof found === 'object') {
    return { ...state, screen: 'K4', isConfirmed: false, done: found.done };
  }
  switch (found) {
    case 'no_answer':
      return unclear(state, state.isStillUnclear);
    case 'unchanged':
      return nothingChanged(state);
    case 'finish':
      return halfDone(state);
    case 'needs_reset':
      return state.path.kind === 'new_key' ? interrupted(state) : showI1(null);
    case 'obsolete':
      return interrupted(state);
  }
};

const finished = (state: KeyState, result: PathResult): KeyState => {
  const { path } = state;
  switch (result.kind) {
    case 'done': {
      const done = { variant: result.variant, someLost: result.rescue === 'some_lost' };
      return { ...state, screen: 'K4', isConfirmed: false, done };
    }
    case 'conditions_changed':
      return leave(state, {
        to: 'N1',
        notice: result.halfDone ? 'backup_kept' : 'nothing_changed',
        reason: result.reason,
      });
    case 'refused':
      if (path.kind === 'start_again') return nothingChanged(state);
      // Another recovery key works already, so this one never will.
      if (path.kind === 'finish') return interrupted(state);
      return { ...state, screen: 'checking' };
    case 'uncertain':
      return { ...state, screen: 'checking' };
  }
};

const close = (state: KeyState): KeyState => {
  switch (state.screen) {
    case 'K1':
    case 'K2':
      return { ...state, screen: 'X1', before: state.screen };
    case 'X1':
    case 'K4':
    case 'I1':
      return leave(state, { to: 'closed' });
    default:
      // The work goes on, and what is unclear stays so until it is solved.
      return state;
  }
};

/** An event that does not belong to the screen changes nothing. */
export function keyFlow(state: KeyState, event: KeyEvent): KeyState {
  const { screen, path } = state;
  switch (event.type) {
    case 'saved':
      return screen === 'K1' ? { ...state, screen: 'K2' } : state;
    case 'show_again':
      return screen === 'K2' ? { ...state, screen: 'K1' } : state;
    case 'confirmed': {
      if (screen !== 'K2') return state;
      const confirmed = { ...state, isConfirmed: true };
      return path.kind === 'start_again'
        ? { ...confirmed, screen: 'left', exit: { to: 'P1' } }
        : work(confirmed);
    }
    case 'identity_confirmed':
      return state.exit?.to === 'P1' ? { ...work(state), exit: null } : state;
    case 'close':
      return close(state);
    case 'keep_going':
      return screen === 'X1' ? { ...state, screen: state.before } : state;
    case 'stop':
      return screen === 'X1' ? leave(state, { to: 'closed' }) : state;
    case 'step':
      return screen === 'K3' ? { ...state, step: event.step } : state;
    case 'finished':
      return screen === 'K3' ? finished(state, event.result) : state;
    case 'checked':
      return screen === 'checking' ? checked(state, event.found) : state;
    case 'check_again':
      return screen === 'K5' || screen === 'K6' || screen === 'U1'
        ? { ...state, screen: 'checking', isStillUnclear: true, wentOn: false }
        : state;
    case 'done':
      return screen === 'K4' ? leave(state, { to: 'closed' }) : state;
    case 'devices':
      return screen === 'K4' ? leave(state, { to: 'D1' }) : state;
    case 'set_up_again':
      return screen === 'I1' ? startKeyFlow(path) : state;
  }
}

/** What to show meanwhile: the work, or the screen whose button asked for the look. */
export const visibleScreen = ({ screen, isStillUnclear, path }: KeyState): KeyScreen => {
  if (screen !== 'checking') return screen;
  if (!isStillUnclear) return 'K3';
  return UNCLEAR_SCREENS[path.kind];
};
