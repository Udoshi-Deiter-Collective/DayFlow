import { createObservable } from './observable';

/** The small part of the question before a sign-out (O1) that every start of the app loads. */

export type SignOutKind = 'sign_out' | 'sign_out_device' | 'delete_account';

export interface SignOutRequest {
  readonly kind: SignOutKind;
  /** For `sign_out_device`. */
  readonly deviceId?: string;
  /** After "Delete account" has worked. The sign-in goes on, so its dialog stays open. */
  readonly onScheduled?: () => void;
}

export const signOutRequest = createObservable<SignOutRequest | null>(null);

/**
 * What the last sign-in or refresh said about the account's messages: that they were started
 * again elsewhere, or that someone waits to do so. Read only by the part that shows it.
 */
export const messengerNote = createObservable<unknown>(undefined);

/** False: this browser has no messages, so the caller goes on by itself as ever. */
export function asksBeforeSignOut(request: SignOutRequest): boolean {
  if (localStorage.getItem('dayflow-messenger-note') === null) return false;
  signOutRequest.set(request);
  return true;
}
