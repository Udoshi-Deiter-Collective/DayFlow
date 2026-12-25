import type { Delivery } from '@dayflow/messenger';
import type { AppClient, AppConversations } from './clientHolder';
import { type SignIn, settleLocalData } from './localData';
import { createObservable } from './observable';
import { isMessengerOffered, openMessengerClient } from './useMessenger';

/**
 * The running client on a device that is ready. It goes on while another page is shown, until the
 * sign-in ends or another tab takes over.
 */

export interface ReadyMessenger {
  readonly scope: string;
  readonly client: AppClient;
}
export const readyMessenger = createObservable<ReadyMessenger | null>(null);

/** Says only that something waits here to be sent. No IDs. */
const UNSENT = 'dayflow-messenger-unsent';
const LOOK_AFTER_MS = 500;
const PENDING: ReadonlySet<Delivery | null> = new Set(['waiting', 'encrypting', 'sending']);

/** Keeps the mark true. `send` sets it at once, because the page may close a moment later. */
export function markUnsent(conversations: AppConversations): AppConversations {
  let isDue = false;
  const look = (): void => {
    isDue = false;
    const isWaiting = conversations.list.getSnapshot().some(({ roomId }) =>
      conversations
        .timeline(roomId)
        .getSnapshot()
        .some(({ delivery }) => PENDING.has(delivery)),
    );
    if (isWaiting) localStorage.setItem(UNSENT, '1');
    else localStorage.removeItem(UNSENT);
  };
  const lookSoon = (): void => {
    if (isDue) return;
    isDue = true;
    setTimeout(look, LOOK_AFTER_MS);
  };
  conversations.list.subscribe(lookSoon);
  lookSoon();
  return {
    ...conversations,
    send: (roomId, content) => {
      localStorage.setItem(UNSENT, '1');
      return conversations.send(roomId, content).finally(lookSoon);
    },
  };
}

/** Call it once this device was found ready. False: the client is gone again. */
export async function showReady(scope: string): Promise<boolean> {
  const opened = await openMessengerClient(scope);
  if (opened.kind !== 'open') return false;
  if (readyMessenger.getSnapshot()?.scope === scope) return true;
  const { client } = opened;
  const mine = { scope, client: { ...client, conversations: markUnsent(client.conversations) } };
  readyMessenger.set(mine);
  void client.closed.then(() => {
    if (readyMessenger.getSnapshot() === mine) readyMessenger.set(null);
  });
  return true;
}

/** At every start of the app in a browser with messages, without the page. */
export async function startMessenger(signIn: SignIn, isLive: boolean): Promise<void> {
  await settleLocalData({ isFresh: signIn.failedRefresh === null, ...signIn });
  const { accountId } = signIn;
  if (accountId === null || !isLive || localStorage.getItem(UNSENT) === null) return;
  if ((await isMessengerOffered()) !== true) return;
  const opened = await openMessengerClient(accountId);
  // Whether this device is ready is found out when the page opens.
  if (opened.kind === 'open') markUnsent(opened.client.conversations);
}
