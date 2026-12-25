import { detectWorkspaceBasePath } from '../../router';

/** Invites as links and codes. The secret part comes after `#`, so no server ever sees it. */

const HELD = 'dayflow-invite';
/** Who saw it first, and for which secret. */
const OWNER = 'dayflow-invite-for';
const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const CODE = /^[0-9A-HJKMNP-TV-Z]{10}$/;

export const inviteLink = (token: string): string =>
  `${location.origin}${detectWorkspaceBasePath(location.pathname)}/messages#invite=${token}`;

/** The one spelling of a pasted link or typed code, as in the relay. Null: neither. */
export function readInvite(raw: string): string | null {
  const text = raw.trim().replace(/^.*#invite=/s, '');
  if (LINK_TOKEN.test(text)) return text;
  const code = text.replace(/[\s-]/g, '').toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0');
  return CODE.test(code) ? code : null;
}

export const hasHeldInvite = (): boolean => sessionStorage.getItem(HELD) !== null;

export function forgetInvite(): void {
  sessionStorage.removeItem(HELD);
  sessionStorage.removeItem(OWNER);
}

/** The invite this tab was opened with, unless another account saw it before. */
export function heldInvite(accountId: string): string | null {
  const secret = sessionStorage.getItem(HELD);
  if (secret === null) return null;
  const [owner, seen] = (sessionStorage.getItem(OWNER) ?? '').split(' ');
  if (seen === secret && owner !== accountId) {
    forgetInvite();
    return null;
  }
  sessionStorage.setItem(OWNER, `${accountId} ${secret}`);
  return secret;
}

/** For people who listen: one character after another, with a pause in the middle. */
export const spelledCode = (code: string): string =>
  code
    .split('-')
    .map((half) => [...half].join(' '))
    .join(', ');
