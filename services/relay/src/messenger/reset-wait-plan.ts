/**
 * What a request to start the wait may lead to (D-40, D-41, D-44). Pure: fresh facts, the factors
 * reported lost and the wait that exists give the one start that is possible, or none. The routes
 * ask it when the check is opened and again when the proof arrives.
 */

import type { StepUpLimits } from '../auth/step-up.js';
import { type FactorFacts, methodAfterLoss, methodFor } from './factors.js';
import type { LostFactor, WaitOverview, WaitView } from './reset-store.js';
import { type Starts, startsOf } from './reset-wait.js';

/** The lists of lost factors that are accepted, strongest first. Empty: only email is there. */
export const LOST_LISTS = [[], ['passkey'], ['totp'], ['passkey', 'totp']] as const;

export interface WaitStart {
  /** The proof that counts when this wait is over. */
  readonly method: 'totp' | 'email';
  /** The proof that starts it. Email where the authenticator is reported lost too. */
  readonly proof: 'totp' | 'email';
  readonly steps: 1 | 2;
  /** The ready wait that this one continues. */
  readonly previousId: string | null;
  /** How many of the 3 starts in 30 days must be free. */
  readonly needs: 0 | 1 | 2;
  readonly email: 'one' | 'first_of_two' | 'second';
}

export type WaitPlan =
  | { readonly kind: 'start'; readonly start: WaitStart }
  /** One is starting, runs or is ready. A second start changes nothing. */
  | { readonly kind: 'exists'; readonly wait: WaitView | { readonly state: 'starting' } }
  /** No wait: a stronger factor counts at once, or nothing counts now. */
  | { readonly kind: 'none' };

const NONE: WaitPlan = { kind: 'none' };
const said = (lost: readonly LostFactor[]): string => lost.join(',');

/** The first wait, for an account without one. */
function firstStart(facts: FactorFacts, lost: readonly LostFactor[]): WaitPlan {
  const choice = lost.length === 0 ? methodFor(facts) : methodAfterLoss(facts, lost);
  if (choice.kind !== 'after_wait') return NONE;
  if (said(lost) === 'passkey,totp') {
    // Two steps down: first the authenticator's wait, started by email because it is lost too.
    const start = { method: 'totp', proof: 'email', steps: 2, needs: 2 } as const;
    return { kind: 'start', start: { ...start, previousId: null, email: 'first_of_two' } };
  }
  const { method } = choice;
  return {
    kind: 'start',
    start: { method, proof: method, steps: 1, previousId: null, needs: 1, email: 'one' },
  };
}

/** The second wait: only after a ready one for the authenticator, when that is reported lost too. */
function secondStart(facts: FactorFacts, ready: WaitView): WaitPlan {
  const choice = methodAfterLoss(facts, ['passkey', 'totp']);
  if (choice.kind !== 'after_wait' || choice.method !== 'email') return NONE;
  return {
    kind: 'start',
    start: {
      method: 'email',
      proof: 'email',
      steps: 2,
      previousId: ready.id,
      // The first of two steps has paid for both.
      needs: ready.step.of === 2 ? 0 : 1,
      email: 'second',
    },
  };
}

export function planFor(
  facts: FactorFacts | null,
  lost: readonly LostFactor[],
  wait: WaitOverview['wait'],
): WaitPlan {
  if (facts === null) return NONE;
  if (wait === null || wait.state === 'over') return firstStart(facts, lost);
  if (wait.state === 'starting' || wait.state === 'waiting') return { kind: 'exists', wait };
  const isNextStep = wait.method === 'totp' && wait.step.at === 1 && said(lost) === 'passkey,totp';
  if (!isNextStep) return { kind: 'exists', wait };
  const next = secondStart(facts, wait);
  // If the second step is not open, the ready wait is all there is.
  return next.kind === 'none' ? { kind: 'exists', wait } : next;
}

export const isSameStart = (a: WaitStart, b: WaitStart): boolean =>
  a.method === b.method &&
  a.proof === b.proof &&
  a.steps === b.steps &&
  a.previousId === b.previousId;

/** What may answer the check that starts this wait. A recovery code stands for its authenticator. */
export const proofLimits = (start: WaitStart | null): Required<StepUpLimits> => ({
  methods: start === null ? [] : start.proof === 'email' ? ['email'] : ['totp', 'recovery_code'],
  credentialIds: [],
});

/** From when enough starts are free for this one, or null if they are now. */
export function possibleAt(starts: Starts, needs: number): number | null {
  if (starts.left >= needs) return null;
  return needs === 2 ? starts.twoFrom : starts.oneFrom;
}

const text = (at: number): string => new Date(at).toISOString();
const textOrNull = (at: number | null): string | null => (at === null ? null : text(at));

/** Times as text, like everything else that the relay answers. */
export function startsAnswer({ now, starts }: Pick<WaitOverview, 'now' | 'starts'>) {
  const { left, oneFrom, twoFrom } = startsOf(now, starts);
  return { left, oneFrom: textOrNull(oneFrom), twoFrom: textOrNull(twoFrom) };
}

export function waitAnswer(wait: WaitOverview['wait']) {
  if (wait === null || wait.state === 'starting') return wait;
  const { startedAt, endsAt, usableUntil, earliestAt, ...rest } = wait;
  return {
    ...rest,
    startedAt: text(startedAt),
    endsAt: text(endsAt),
    usableUntil: text(usableUntil),
    earliestAt: text(earliestAt),
  };
}
