import type { Choice, IdentityFacts, LostFactor, Method, Wait, Way } from './identityCheck';

/**
 * Where the relay's answers lead on the way to starting again: the state tables of L1, L2, P1 and
 * P2 in 03-UI-SPEC as data. No React, no SDK, no clock. The relay names the way; nothing here
 * tries another one.
 */

/** Where the person came from. `row12`: routing row 12, so no key works. */
export type Origin = 'R1' | 'row12' | 'I1' | 'A2';

export type P2Reason =
  /** A way was added, replaced or removed less than 24 hours ago. */
  | { readonly kind: 'settling'; readonly until: number }
  | { readonly kind: 'sign_in_again'; readonly method: Method }
  /** The last way was reported lost, and no other is left. */
  | { readonly kind: 'no_next_way'; readonly method: 'passkey' | 'totp' }
  | { readonly kind: 'none' };

export type WaitWhy = 'only_email' | 'lost' | 'first_setup_refused';

export interface WaitPlan {
  readonly why: WaitWhy;
  /** What the person reported lost, strongest first. */
  readonly lost: readonly LostFactor[];
  /** The proof that starts the wait. */
  readonly method: 'totp' | 'email';
}

export type Next =
  /** `none`: no clear answer, so nothing can be offered but to ask again. */
  | { readonly to: 'L2'; readonly answer: 'now'; readonly method: 'passkey' | 'totp' }
  | { readonly to: 'L2'; readonly answer: 'after_wait' | 'none' }
  | { readonly to: 'P2'; readonly reason: P2Reason }
  | ({ readonly to: 'W0' } & WaitPlan)
  | { readonly to: 'W1'; readonly wait: Wait }
  /** `method`: null until the relay names it with the check. */
  | { readonly to: 'P1'; readonly way: Way; readonly method: Method | null }
  /** An ordinary refusal after I1. */
  | { readonly to: 'I1' };

const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index]);

/** A wait that takes the place of L2 and I1. */
export const runningWait = (facts: IdentityFacts): Wait | null => {
  const { wait } = facts;
  if (wait === null || wait === 'starting' || wait.state === 'over') return null;
  return wait;
};

type Closed = Exclude<Choice, { readonly kind: 'now' | 'after_wait' }>;
const reasonOf = (choice: Closed): P2Reason => choice;

/** After "I have no key and no device", and after every "Try again" on L2. */
export function afterAsking(facts: IdentityFacts | null): Next {
  // A refused or missing answer never opens P2.
  if (facts === null || facts.wait === 'starting') return { to: 'L2', answer: 'none' };
  const wait = runningWait(facts);
  if (wait !== null) return { to: 'W1', wait };
  const { choice } = facts;
  switch (choice.kind) {
    case 'now':
      return { to: 'L2', answer: 'now', method: choice.method };
    case 'after_wait':
      return { to: 'L2', answer: 'after_wait' };
    default:
      return { to: 'P2', reason: reasonOf(choice) };
  }
}

/** "Continue without them" on L2. Null: the answer on the screen allows nothing. */
export function afterContinue(facts: IdentityFacts | null): Next | null {
  if (facts === null) return null;
  const { choice } = facts;
  if (choice.kind === 'now') return { to: 'P1', way: { way: 'now' }, method: choice.method };
  if (choice.kind !== 'after_wait') return null;
  return { to: 'W0', why: choice.why, lost: [], method: choice.method };
}

/**
 * "I can't use this any more" on P1 and W0. `isFirstSetup`: after I1 and before any refusal, the
 * next way counts at once and whatever its age (D-46).
 */
export function afterLoss(
  facts: IdentityFacts | null,
  lostBefore: readonly LostFactor[],
  method: LostFactor,
  isFirstSetup: boolean,
): Next {
  const lost = [...lostBefore, method];
  const next = facts?.afterLoss.find((entry) => sameList(entry.lost, lost))?.choice;
  const noNextWay: Next = { to: 'P2', reason: { kind: 'no_next_way', method } };
  if (next === undefined || next.kind === 'none') return noNextWay;
  if (isFirstSetup) {
    return {
      to: 'P1',
      way: { way: 'first_setup', lost },
      method: 'method' in next ? next.method : null,
    };
  }
  switch (next.kind) {
    case 'after_wait':
      return { to: 'W0', why: 'lost', lost, method: next.method };
    case 'settling':
    case 'sign_in_again':
      return { to: 'P2', reason: reasonOf(next) };
    case 'now':
      // A weaker way never counts at once.
      return noNextWay;
  }
}

/** The upload after I1 was refused. With `firstSetupRefused` the normal way follows; no error. */
export function afterRefusedSetup(facts: IdentityFacts | null): Next {
  if (facts === null || !facts.firstSetupRefused) return { to: 'I1' };
  const wait = runningWait(facts);
  if (wait !== null) return { to: 'W1', wait };
  const { choice } = facts;
  switch (choice.kind) {
    case 'now':
      return { to: 'L2', answer: 'now', method: choice.method };
    case 'after_wait':
      return { to: 'W0', why: 'first_setup_refused', lost: [], method: choice.method };
    default:
      return { to: 'P2', reason: reasonOf(choice) };
  }
}

/** Whether the relay still accepts the way that P1 shows. Without an answer nobody knows: yes. */
export function isStillOpen(facts: IdentityFacts | null, way: Way, method: Method): boolean {
  if (facts === null) return true;
  switch (way.way) {
    case 'now':
      return facts.choice.kind === 'now' && facts.choice.method === method;
    case 'after_wait': {
      const { wait } = facts;
      return (
        wait !== null && wait !== 'starting' && wait.id === way.waitId && wait.state === 'ready'
      );
    }
    case 'first_setup':
      return !facts.firstSetupRefused;
  }
}

/** A wait can be used for starting again only once it is `ready`, and only this one. */
export const mayUseWait = (facts: IdentityFacts | null, waitId: string): boolean =>
  facts !== null && isStillOpen(facts, { way: 'after_wait', waitId }, 'email');

/** Whether the way that P1 shows can be reported lost at all. */
export const canBeLost = (method: Method | null): method is LostFactor =>
  method === 'passkey' || method === 'totp';
