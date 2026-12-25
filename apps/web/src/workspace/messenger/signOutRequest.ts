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

// Short, because every start of the app loads it.
const has = (names: unknown, name = 'dayflow-messenger-'): boolean =>
  JSON.stringify(names).includes(name);

/** Whether the messenger left a mark here. Null: storage is blocked, which must stop nothing. */
export function hasMark(name?: string): boolean | null {
  try {
    return has(Object.keys(localStorage), name);
  } catch {
    return null;
  }
}

/** False: this browser has no messages, so the caller goes on by itself as ever. */
export async function asksBeforeSignOut(request: SignOutRequest): Promise<boolean> {
  try {
    // Without the note, the stores themselves tell.
    const isAsked = hasMark('dayflow-messenger-note') ?? has(await indexedDB.databases());
    if (isAsked) signOutRequest.set(request);
  } catch {
    // Nothing can be read, so nothing is known that could be lost.
  }
  return signOutRequest.getSnapshot() !== null;
}
