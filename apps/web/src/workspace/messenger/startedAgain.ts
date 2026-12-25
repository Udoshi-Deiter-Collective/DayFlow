import type { Mark } from './notices';

/** A1 and A2 (UI-SPEC): what they say, and what this browser knows without the package's client. */

export const A1_HEADING = 'Your messages were started again';
export const A2_HEADING = 'Protect your account now';
export const NOT_SHOWN = 'Starting again did not show the other person your earlier messages.';
/** The line of R1 after "Yes", where this browser holds keys from the earlier setup. */
export const STAY_SIGNED_IN =
  'Stay signed in here. This device may be the only one that still has your earlier messages.';
export const ANSWER_NOT_SAVED = 'We couldn’t save your answer. Nothing was changed. Try again.';

/** "Nothing is deleted" is literally true: the package deletes nothing because of the mark. */
export const a1Text = (
  at: number,
  holdsEarlier: boolean,
  when: (at: number) => string,
): readonly string[] => [
  `On ${when(at)}, someone passed the identity check on your account and started your messages again. Your old recovery key no longer works.`,
  ...(holdsEarlier
    ? [
        'This device still has its copy of your earlier messages. Nothing is deleted while you decide.',
      ]
    : []),
  'Was that you?',
];

export const a2Steps = (holdsEarlier: boolean): readonly string[] => [
  'Change the password of your email.',
  `Sign out every device you don’t know.${
    holdsEarlier ? ' Stay signed in on this one, because it still has your messages.' : ''
  }`,
  'Remove every passkey or authenticator app you don’t know.',
  'Tell your contacts in another way that messages from you may not be from you.',
  'Come back here and start again. You get a new recovery key that only you have. DayFlow may ask you to wait first.',
];

interface LocalLook {
  current(scope: string): Promise<unknown>;
  holdsStore(scope: string): Promise<boolean>;
}

/** The stored IDs and the crypto database must both exist. Uncertain counts as "no". */
export async function holdsEarlierKeys(local: LocalLook, scope: string | null): Promise<boolean> {
  if (scope === null) return false;
  try {
    return (await local.current(scope)) !== null && (await local.holdsStore(scope));
  } catch {
    return false;
  }
}

/** A1 or A2 opens before anything else of the messenger, also on a device that is ready. */
export const needsMarkAnswer = (mark: Mark | null): boolean =>
  mark !== null && (mark.mustAnswer || mark.answer === 'not_me');
