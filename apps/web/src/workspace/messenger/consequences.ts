import type { RealState } from '@dayflow/messenger';

/**
 * What may be said and offered on W0, W1, P1, P2 and X1 (03-UI-SPEC, 'When "nothing was deleted"
 * would be untrue'). No React, no SDK, no clock. No screen decides this for itself.
 */

export interface ConsequenceFacts {
  /** Of the wait, from the relay. */
  readonly used: boolean | 'unknown';
  readonly origin: 'I1' | 'A2' | 'other';
  /** Asked in this opening, not remembered. Null: not asked, or no answer. */
  readonly real: RealState | null;
  /** An old local store that was not rescued. */
  readonly oldStoreHere: boolean;
  /** An earlier setup existed or could not be ruled out. */
  readonly refusedAfterI1: boolean;
}

export interface Consequences {
  readonly soFar: 'nothing_deleted' | 'wait_deletes_nothing' | 'may_be_gone' | 'say_nothing';
  readonly thisTry: 'nothing_changed' | 'this_try_changed_nothing';
  /** The warning on P1. */
  readonly afterThis: 'gone' | 'may_be_gone' | 'no_warning';
  readonly noKeyWorks: boolean;
  /** "Enter my key". */
  readonly offerKey: boolean;
  /** W1, already used. */
  readonly mentionCompleteSetup: boolean;
}

/** The state of routing row 12. */
const isBeyondRepair = (real: RealState | null): boolean =>
  real?.kind === 'no_usable_setup' && !real.holdsKeys;

/**
 * From A2 a complete setup may be the other person's. From I1 one that has appeared since is this
 * person's own, so its key works.
 */
const noKeyWorksFor = ({ origin, real }: ConsequenceFacts): boolean =>
  origin === 'A2' || (origin === 'I1' && real?.kind !== 'complete') || isBeyondRepair(real);

export function consequences(facts: ConsequenceFacts): Consequences {
  const { used, origin, real, oldStoreHere, refusedAfterI1 } = facts;
  const noKeyWorks = noKeyWorksFor(facts);
  const mayBeGone = oldStoreHere || refusedAfterI1;
  if (used !== false) {
    const isComplete = real?.kind === 'complete';
    const hasCertainlyNone = real?.kind === 'no_keys' || real?.kind === 'no_usable_setup';
    const offerKey = isComplete && origin !== 'A2';
    return {
      soFar: used === true ? 'may_be_gone' : 'say_nothing',
      thisTry: 'this_try_changed_nothing',
      afterThis: mayBeGone ? 'may_be_gone' : hasCertainlyNone ? 'no_warning' : 'gone',
      noKeyWorks,
      offerKey,
      mentionCompleteSetup: offerKey,
    };
  }
  if (noKeyWorks) {
    return {
      soFar: 'wait_deletes_nothing',
      thisTry: 'this_try_changed_nothing',
      afterThis: mayBeGone ? 'may_be_gone' : origin === 'I1' ? 'no_warning' : 'gone',
      noKeyWorks,
      offerKey: false,
      mentionCompleteSetup: false,
    };
  }
  return {
    soFar: 'nothing_deleted',
    thisTry: 'nothing_changed',
    afterThis: oldStoreHere ? 'may_be_gone' : 'gone',
    noKeyWorks,
    offerKey: true,
    mentionCompleteSetup: false,
  };
}

/** The words for it, the same on every screen (03-UI-SPEC). Null: the sentence is left out. */
export const SO_FAR: Readonly<Record<Consequences['soFar'], string | null>> = {
  nothing_deleted: 'Nothing has been deleted.',
  wait_deletes_nothing: 'The wait itself deletes nothing.',
  may_be_gone: 'Starting again was already tried. Your earlier messages may be gone for good.',
  say_nothing: null,
};
export const THIS_TRY: Readonly<Record<Consequences['thisTry'], string>> = {
  nothing_changed: 'Nothing was changed.',
  this_try_changed_nothing: 'This try changed nothing.',
};
export const AFTER_THIS: Readonly<Record<Consequences['afterThis'], string | null>> = {
  gone: 'After this step, your earlier messages are gone for good.',
  may_be_gone: 'After this step, your earlier messages may be gone for good.',
  no_warning: null,
};

/**
 * What W1 may say about a wait. One that was used counts like a start again that was tried, whatever
 * else is known: the earlier messages may be gone, and what is left is to finish.
 */
export function waitSays(
  wait: { readonly used: boolean },
  said: Pick<Consequences, 'soFar'>,
): { readonly soFar: Consequences['soFar']; readonly finishes: boolean } {
  return wait.used
    ? { soFar: 'may_be_gone', finishes: true }
    : { soFar: said.soFar, finishes: false };
}
