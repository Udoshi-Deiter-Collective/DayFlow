import type { IdentityFacts, LostFactor, Starts, WaitStarted } from './identityCheck';
import { runningWait, type WaitPlan } from './startAgainFlow';

/**
 * The course of W0, the screen before a wait: its state table in 03-UI-SPEC as code. No React, no
 * clock. "Has not begun" is said only after the relay said so.
 */

export type WaitProblem =
  | 'wrong_code'
  /** The mail server did not take the email. */
  | 'email_failed'
  | 'refused'
  /** No clear answer: nobody knows yet whether the wait has begun. */
  | 'unclear'
  /** "Check again" found none. */
  | 'not_begun';

export interface AskWait extends WaitPlan {
  readonly kind: 'ask';
  /** The second wait, begun from W1 after the first one is ready. */
  readonly isSecond: boolean;
  /** Two waits are ahead (D-44). */
  readonly steps: 1 | 2;
  readonly maskedEmail: string | null;
  /** A weaker way is left, so "I can't use this any more" is offered. */
  readonly canReportLost: boolean;
  readonly throwAwayKey: boolean;
  readonly isWorking: boolean;
  readonly isChecking: boolean;
  readonly problem: WaitProblem | null;
  /** Counts, so that the same problem again is read out again. */
  readonly problems: number;
  /** Grows whenever the field has to be emptied. */
  readonly emptied: number;
  /** The proof was used up. The next try needs a new check, and a new code if it is by email. */
  readonly needsNewProof: boolean;
}

export interface NoStart {
  readonly kind: 'no_start';
  readonly reason: 'none_left' | 'two_needed' | 'second_none_left';
  /** From when enough starts are free. Null: the relay did not say. */
  readonly possibleAt: number | null;
  /** Second wait: until when the first one can still be used. */
  readonly usableUntil: number | null;
}

export type WaitState = AskWait | NoStart;

export type WaitEvent =
  | { readonly type: 'submitted' | 'check_again' | 'new_proof' }
  | { readonly type: 'answered'; readonly result: Exclude<WaitStarted, { kind: 'started' }> }
  /** The answer to "Check again". A wait that runs is not an event of this screen: W1 opens. */
  | { readonly type: 'checked'; readonly facts: IdentityFacts | null };

/** Two lost ways need two waits, and a second wait is one of them already. */
const stepsOf = (lost: readonly LostFactor[], isSecond: boolean): 1 | 2 =>
  lost.length === 2 && !isSecond ? 2 : 1;

const noStart = (
  steps: 1 | 2,
  isSecond: boolean,
  possibleAt: number | null,
  usableUntil: number | null,
): NoStart => ({
  kind: 'no_start',
  reason: isSecond ? 'second_none_left' : steps === 2 ? 'two_needed' : 'none_left',
  possibleAt,
  usableUntil,
});

/** Null: enough starts are free, or the relay did not say. */
const tooFew = (starts: Starts | null, steps: 1 | 2): { readonly from: number | null } | null => {
  if (starts === null || starts.left >= steps) return null;
  return { from: steps === 2 ? starts.twoFrom : starts.oneFrom };
};

export interface WaitOpening extends WaitPlan {
  readonly isSecond?: boolean;
  readonly throwAwayKey?: boolean;
  /** Of the first wait, for the second. */
  readonly usableUntil?: number | null;
}

/** W0 as it opens, from what `GET` said. No code is sent before this has said that a wait can start. */
export function openWait(facts: IdentityFacts, plan: WaitOpening): WaitState {
  const { why, lost, method, isSecond = false, throwAwayKey = false, usableUntil = null } = plan;
  const steps = stepsOf(lost, isSecond);
  const few = tooFew(facts.starts, steps);
  if (few !== null) return noStart(steps, isSecond, few.from, usableUntil);
  const next = facts.afterLoss.find(
    (entry) => entry.lost.length === lost.length + 1 && entry.lost.at(-1) === 'totp',
  )?.choice;
  return {
    kind: 'ask',
    why,
    lost,
    method,
    isSecond,
    steps,
    maskedEmail: facts.maskedEmail,
    // For an authenticator app only, and only if the relay knows a way after it.
    canReportLost: method === 'totp' && !isSecond && next?.kind === 'after_wait',
    throwAwayKey,
    isWorking: false,
    isChecking: false,
    problem: null,
    problems: 0,
    emptied: 0,
    needsNewProof: false,
  };
}

const told = (state: AskWait, problem: WaitProblem, isUsedUp: boolean): AskWait => ({
  ...state,
  isWorking: false,
  isChecking: false,
  problem,
  problems: state.problems + 1,
  emptied: state.emptied + (isUsedUp ? 1 : 0),
  needsNewProof: state.needsNewProof || isUsedUp,
});

/** An event that does not fit the screen changes nothing. */
export function waitFlow(state: WaitState, event: WaitEvent): WaitState {
  if (state.kind !== 'ask') return state;
  switch (event.type) {
    case 'submitted':
      return state.isWorking
        ? state
        : { ...state, isWorking: true, isChecking: false, problem: null };
    case 'new_proof':
      return { ...state, needsNewProof: false };
    case 'check_again':
      return state.problem === 'unclear' ? { ...state, isChecking: true } : state;
    case 'answered': {
      const { result } = event;
      if (result.kind === 'wrong_code') return told(state, 'wrong_code', false);
      if (result.kind === 'unclear') return told(state, 'unclear', false);
      if (result.reason === 'limit') {
        return noStart(state.steps, state.isSecond, result.possibleAt, null);
      }
      // The proof went with the try, so the same code can't be sent a second time.
      return told(state, result.reason === 'email' ? 'email_failed' : 'refused', true);
    }
    case 'checked': {
      if (state.problem !== 'unclear') return state;
      const { facts } = event;
      // `starting`: for 30 seconds it can still become a wait.
      if (facts === null || facts.wait === 'starting' || runningWait(facts) !== null) {
        return told(state, 'unclear', false);
      }
      return told(state, 'not_begun', true);
    }
  }
}
