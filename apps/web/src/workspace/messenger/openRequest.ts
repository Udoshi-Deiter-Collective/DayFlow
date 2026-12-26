/**
 * A request from the board or from Glance to open the messenger, and maybe the chat with someone.
 * The name is matched on this device only, against names that this device already holds.
 */

import { createObservable } from './observable';

export interface OpenRequest {
  /** What the person typed. Null: just the messenger. */
  readonly name: string | null;
}

export const openRequest = createObservable<OpenRequest | null>(null);

/** Here, and not with what computes the card: the initial chunks need only the id. */
export const WAITING_ID = 'hub-messenger-waiting';
