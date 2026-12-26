/**
 * Signing out removes this browser's keys. Without a recovery key the earlier encrypted messages go
 * with them, so that is said first. Noted where every way of signing out can see it, also where
 * chat is not running.
 */

const noteOf = (accountId: string): string => `df.chat.unsaved-keys.${accountId}`;

export function noteUnsavedKeys(accountId: string, isAtRisk: boolean): void {
  if (isAtRisk) globalThis.localStorage?.setItem(noteOf(accountId), '1');
  else globalThis.localStorage?.removeItem(noteOf(accountId));
}

/** False: the person would rather save a recovery key first. */
export function mayForgetKeys(accountId: string | null): boolean {
  if (accountId === null || !globalThis.localStorage?.getItem(noteOf(accountId))) return true;
  return window.confirm(
    'Sign out and lose earlier encrypted messages?\n\nYou have not saved a recovery key. This browser holds the only way to read them. To keep them, choose Cancel, then Recovery key in Messenger.',
  );
}
