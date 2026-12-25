/**
 * The identity check for starting messages again, on top of the shared one (D-13, D-34). The shared
 * check knows challenges, codes, limits and single use. Here is only what goes beyond it: one
 * method, chosen from fresh facts at the start and again when the proof arrives.
 */

import type { StepUpLimits, StepUpPurpose, StepUpResult } from '../auth/step-up.js';
import {
  type FactorFacts,
  type Method,
  type MethodChoice,
  methodAfterLoss,
  methodFor,
  methodForFirstSetup,
} from './factors.js';
import type { WaitOverview } from './reset-store.js';

/** A purpose of its own, so that a proof for anything else is worth nothing here, and the reverse. */
export const START_AGAIN: StepUpPurpose = 'messenger.start_again';

/** After the wait of 24 hours: the factor that the wait was for, proven anew. */
export const START_AGAIN_AFTER_WAIT: StepUpPurpose = 'messenger.start_again_after_wait';
/** An interrupted first setup (D-46). What it opens counts only if Synapse never had a setup. */
export const FIRST_SETUP: StepUpPurpose = 'messenger.first_setup';

/**
 * What the person was shown. The relay compares it with fresh facts and never takes another way in
 * place of the one named.
 */
export const WAYS = ['now', 'after_wait', 'first_setup'] as const;
export type Way =
  | { readonly way: 'now' }
  | { readonly way: 'after_wait'; readonly waitId: string }
  | { readonly way: 'first_setup'; readonly lost: readonly ('passkey' | 'totp')[] };

export const PURPOSE_OF: Readonly<Record<Way['way'], StepUpPurpose>> = {
  now: START_AGAIN,
  after_wait: START_AGAIN_AFTER_WAIT,
  first_setup: FIRST_SETUP,
};

/** What may answer for one method. A recovery code stands for its authenticator. */
export function limitsOfMethod(
  method: Method,
  passkeyIds: readonly string[] = [],
): Required<StepUpLimits> {
  if (method === 'passkey') return { methods: ['passkey'], credentialIds: passkeyIds };
  return { methods: method === 'totp' ? ['totp', 'recovery_code'] : ['email'], credentialIds: [] };
}

const NOTHING: Required<StepUpLimits> = { methods: [], credentialIds: [] };

/**
 * After the wait: only this wait, only while it is ready, and only the factor it was for. The
 * store decides the same again under its lock when the permission is made and when it is used.
 */
export function limitsAfterWait(
  wait: WaitOverview['wait'],
  waitId: string,
): Required<StepUpLimits> {
  if (wait === null || wait.state !== 'ready' || wait.id !== waitId) return NOTHING;
  return limitsOfMethod(wait.method);
}

/**
 * An interrupted first setup: the strongest factor that is there and not reported lost, whatever
 * its age. `lost` must name the strongest factors that the account has, in order, and nothing else.
 */
export function limitsForFirstSetup(
  facts: FactorFacts | null,
  lost: readonly ('passkey' | 'totp')[],
): Required<StepUpLimits> {
  if (facts === null) return NOTHING;
  const has = [
    ...(facts.passkeys.length > 0 ? ['passkey'] : []),
    ...(facts.totpVerifiedAt !== null ? ['totp'] : []),
  ];
  if (lost.some((factor, index) => has[index] !== factor)) return NOTHING;
  const named = methodForFirstSetup(facts, lost);
  return named === null ? NOTHING : limitsOfMethod(named.method, named.passkeyIds);
}

/** A choice as the browser gets it: no credential IDs, and times as text. */
export type ChoiceView =
  | { readonly kind: 'now'; readonly method: 'passkey' | 'totp' }
  | {
      readonly kind: 'after_wait';
      readonly method: 'totp' | 'email';
      readonly why: 'only_email' | 'lost';
    }
  | { readonly kind: 'settling'; readonly until: string }
  | { readonly kind: 'sign_in_again'; readonly method: 'passkey' | 'totp' | 'email' }
  | { readonly kind: 'none' };

export function viewOf(choice: MethodChoice): ChoiceView {
  if (choice.kind === 'now') return { kind: 'now', method: choice.method };
  if (choice.kind === 'settling') {
    return { kind: 'settling', until: new Date(choice.until).toISOString() };
  }
  return choice;
}

/** Without facts the sign-in is unknown, and nothing counts. */
export const choiceFor = (facts: FactorFacts | null): MethodChoice =>
  facts === null ? { kind: 'none' } : methodFor(facts);

const LOSS_LISTS = [['passkey'], ['passkey', 'totp'], ['totp']] as const;

/**
 * For each list of lost factors that is accepted, what would come next. A screen then knows
 * beforehand whether there is a next way. Empty if nothing weaker is left.
 */
export function waysAfterLoss(
  facts: FactorFacts | null,
): readonly { readonly lost: readonly ('passkey' | 'totp')[]; readonly choice: ChoiceView }[] {
  if (facts === null) return [];
  return LOSS_LISTS.map((lost) => ({ lost, choice: viewOf(methodAfterLoss(facts, lost)) })).filter(
    ({ choice }) => choice.kind !== 'none',
  );
}

/**
 * What may answer the shared check: exactly the one method, and for a passkey the credentials that
 * count. A recovery code stands for its authenticator, as in the shared check. If the way is not
 * open, nothing may answer.
 */
export function limitsFor(choice: MethodChoice): Required<StepUpLimits> {
  if (choice.kind !== 'now') return { methods: [], credentialIds: [] };
  return limitsOfMethod(choice.method, choice.passkeyIds);
}

/** Whether a passed check is one that these limits would have allowed. */
export function isWithin(result: StepUpResult, limits: Required<StepUpLimits>): boolean {
  if (result.source !== 'check' || !limits.methods.some((method) => method === result.method)) {
    return false;
  }
  return (
    result.method !== 'passkey' ||
    (result.credentialId !== null && limits.credentialIds.includes(result.credentialId))
  );
}

/** Enough to recognise one's own address, and too little to learn it. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '•••';
  return `${email.slice(0, 1)}•••${email.slice(at)}`;
}
