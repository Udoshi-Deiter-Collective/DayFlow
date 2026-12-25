import type { KeyProblem } from '@dayflow/messenger';
import type { ScreenReason } from './routing';

/** The course of R1 to R3: the state tables of 03-UI-SPEC as code. Never a part of the key. */

/** Why this device needs the key. A mismatch has one reason for every cause (D-06). */
export type RestoreReason = Extract<
  ScreenReason,
  'new_device' | 'store_cleared' | 'mismatch' | 'set_up_again'
>;

export type RestoreState =
  | {
      readonly screen: 'R1';
      readonly isChecking: boolean;
      readonly problem: KeyProblem | null;
      /** Counts, so that the same problem again moves the focus again. */
      readonly problems: number;
    }
  | { readonly screen: 'R2'; readonly percent: number | null; readonly isPaused: boolean }
  | { readonly screen: 'R3'; readonly isWhole: boolean; readonly someLost: boolean }
  | { readonly screen: 'left' };

export type RestoreEvent =
  | { readonly type: 'submitted' | 'paused' | 'try_again' | 'key_needed' | 'left' }
  | { readonly type: 'problem'; readonly problem: KeyProblem }
  | { readonly type: 'progress'; readonly percent: number | null }
  | { readonly type: 'finished'; readonly isWhole: boolean; readonly someLost: boolean };

export const ENTER_KEY: Extract<RestoreState, { readonly screen: 'R1' }> = {
  screen: 'R1',
  isChecking: false,
  problem: null,
  problems: 0,
};
export const RESTORING: Extract<RestoreState, { readonly screen: 'R2' }> = {
  screen: 'R2',
  percent: null,
  isPaused: false,
};

/** An event that does not fit the screen changes nothing. */
export function restoreFlow(state: RestoreState, event: RestoreEvent): RestoreState {
  if (event.type === 'left') return { screen: 'left' };
  if (state.screen === 'R1') {
    switch (event.type) {
      case 'submitted':
        return { ...state, isChecking: true, problem: null };
      case 'problem':
        return { ...ENTER_KEY, problem: event.problem, problems: state.problems + 1 };
      case 'progress':
        return { ...RESTORING, percent: event.percent };
      case 'paused':
        return { ...RESTORING, isPaused: true };
      default:
        break;
    }
  }
  if (state.screen === 'R2') {
    switch (event.type) {
      case 'progress':
        // Every try begins without a number. Only a number shows that this one gets on.
        return event.percent === null ? state : { ...RESTORING, percent: event.percent };
      case 'paused':
        return { ...state, isPaused: true };
      case 'try_again':
        return { ...state, isPaused: false };
      case 'key_needed':
        return ENTER_KEY;
      default:
        break;
    }
  }
  if (event.type === 'finished' && (state.screen === 'R1' || state.screen === 'R2')) {
    return { screen: 'R3', isWhole: event.isWhole, someLost: event.someLost };
  }
  return state;
}
