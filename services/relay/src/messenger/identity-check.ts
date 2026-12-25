/**
 * The identity check for starting messages again, on top of the shared one (D-13, D-34). The shared
 * check knows challenges, codes, limits and single use. Here is only what goes beyond it: one
 * method, chosen from fresh facts at the start and again when the proof arrives.
 */

import type { StepUpLimits, StepUpPurpose, StepUpResult } from '../auth/step-up.js';
import { type FactorFacts, type MethodChoice, methodAfterLoss, methodFor } from './factors.js';

/** A purpose of its own, so that a proof for anything else is worth nothing here, and the reverse. */
export const START_AGAIN: StepUpPurpose = 'messenger.start_again';

/** What the person was shown. The relay compares it with fresh facts and takes no other way. */
export const WAYS = ['now'] as const;
export type Way = (typeof WAYS)[number];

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
  return choice.method === 'passkey'
    ? { methods: ['passkey'], credentialIds: choice.passkeyIds }
    : { methods: ['totp', 'recovery_code'], credentialIds: [] };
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
