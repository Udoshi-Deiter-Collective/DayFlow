/** The announcement that goes out before a wait begins. Texts: UI-SPEC M1, word for word. */

import { utcDateTime } from './security-notice-worker.js';

export interface Announcement {
  /** One wait, the first of two, or the second and last. */
  readonly kind: 'one' | 'first_of_two' | 'second';
  /** When the request arrived. The end is not known yet, so the email cannot name it. */
  readonly at: string;
  /** The proof that started a single wait. Both steps of two are started by email. */
  readonly confirmedBy: 'totp' | 'email';
  /** The page with the one button, with the token behind `#`. */
  readonly link: string;
}

const BY_EMAIL = 'a code sent to this address';

/**
 * It says in every case that earlier messages may be gone for good (D-46): the relay cannot rule it
 * out. It has no code in it, and its only link stops the wait.
 */
export function announcementEmail({ kind, at, confirmedBy, link }: Announcement): {
  readonly subject: string;
  readonly text: string;
} {
  const when = utcDateTime(at);
  const opening = {
    one: [
      `On ${when}, someone confirmed ${confirmedBy === 'email' ? BY_EMAIL : 'your authenticator app'} and asked to start your DayFlow messages again.`,
      'This can happen about 24 hours after this email was sent, once they confirm it again. Your earlier messages may then be gone for good.',
    ],
    first_of_two: [
      `On ${when}, someone confirmed ${BY_EMAIL} and asked to start your DayFlow messages again. They said that your passkey and your authenticator app are lost.`,
      'About 24 hours after this email was sent, they can use your authenticator app after all, or start a second wait of about 24 hours to use a code by email instead. You would get another email then. Your earlier messages may be gone for good at the end.',
    ],
    second: [
      `On ${when}, someone confirmed ${BY_EMAIL} and started the second and last wait.`,
      'About 24 hours after this email was sent, they can start your DayFlow messages again with one more code sent to this address. Your earlier messages may then be gone for good.',
    ],
  }[kind];
  return {
    subject:
      kind === 'second'
        ? 'someone asked again to start your messages again'
        : 'someone asked to start your messages again',
    text: [
      ...opening,
      'If this was you, there is nothing to do now.',
      `If it wasn't you, stop it here: ${link}`,
      'The link opens a page with one button. It never asks for a password, a code or a key. If a page does, close it. You can also stop it in DayFlow on any device where you are signed in.',
    ].join('\n\n'),
  };
}
