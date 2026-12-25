import type {
  KeyPath,
  MessengerClient,
  MessengerConversations,
  MessengerKeys,
  MessengerTrust,
  OpenResult,
  PersonName,
  Readable,
  RelayPort,
} from '@dayflow/messenger';
import type { KeySession } from './keySession';
import { loadMessenger } from './loadMessenger';
import { noTrust, notYet } from './notYet';
import { createObservable } from './observable';
import type { RestoreSession } from './restoreSession';

/**
 * The one open client of this tab. It outlives the dialog, so that a setup, a restore or a backup
 * goes on after closing it.
 */

/** What the package can do with keys before starting again exists. */
export type AppKeys = Pick<
  MessengerKeys,
  | 'inspect'
  | 'prepare'
  | 'checkText'
  | 'restore'
  | 'continueRestore'
  | 'rescue'
  | 'settleKeptStores'
  | 'hasKeptStore'
> & {
  run(
    path: Extract<KeyPath, { readonly kind: 'setup' | 'finish' }>,
    key: Parameters<MessengerKeys['run']>[1],
    onStep: Parameters<MessengerKeys['run']>[2],
  ): ReturnType<MessengerKeys['run']>;
};
export interface AppConversations extends MessengerConversations {
  /** By user ID: people in groups, also those seen before. For contacts the app has a fresher name. */
  readonly names: Readable<Readonly<Record<string, string>>>;
  rememberNames(names: readonly PersonName[]): Promise<void>;
}
export type AppTrust = Pick<MessengerTrust, 'person' | 'sendWithoutChecking'>;
export interface AppClient
  extends Pick<MessengerClient, 'backup' | 'close' | 'closed' | 'pauseSending'> {
  readonly keys: AppKeys;
  readonly conversations: AppConversations;
  readonly trust: AppTrust;
  /** Of this person. The package does not say it. */
  readonly userId: string;
}
export type LoadStep = 'downloading' | 'opening' | 'connecting';

interface Held {
  readonly scope: string;
  readonly opening: Promise<OpenResult<AppClient>>;
}

let held: Held | null = null;
export const loadStep = createObservable<LoadStep>('downloading');
/** The course of the key screens, while one is running. */
export const keySession = createObservable<KeySession | null>(null);
/** The course of R1 to R3, likewise. */
export const restoreSession = createObservable<RestoreSession | null>(null);

const release = (mine: Held): void => {
  if (held !== mine) return;
  held = null;
  keySession.getSnapshot()?.stop();
  keySession.set(null);
  restoreSession.getSnapshot()?.stop();
  restoreSession.set(null);
};

async function create(accountScope: string, relay: RelayPort): Promise<OpenResult<AppClient>> {
  loadStep.set('downloading');
  const messenger = await loadMessenger();
  let userId = '';
  const result = await messenger.createMessengerClient({
    accountScope,
    relay: {
      ...relay,
      openSession: async (resumeDeviceId) => {
        const result = await relay.openSession(resumeDeviceId);
        if (result.kind === 'session') userId = result.session.userId;
        return result;
      },
    },
    now: Date.now,
    onStep: (step) => loadStep.set(step),
  });
  if (result.kind !== 'open') return result;
  const { client } = result;
  return {
    kind: 'open',
    client: {
      userId,
      keys: client.keys,
      conversations: { ...notYet(), ...client.conversations },
      trust: { trust: noTrust, ...client }.trust,
      closed: client.closed,
      close: () => client.close(),
      backup: client.backup,
      pauseSending: (isPaused) => client.pauseSending(isPaused),
    },
  };
}

/** Opens the client of this account, or answers with the one that is open. */
export async function openClient(scope: string, relay: RelayPort): Promise<OpenResult<AppClient>> {
  if (held?.scope === scope) return held.opening;
  await closeClient(null);
  // Somebody may have come first meanwhile.
  if (held !== null) return openClient(scope, relay);
  const mine: Held = {
    scope,
    opening: create(scope, relay).catch(() => ({ kind: 'unavailable' }) as const),
  };
  held = mine;
  const result = await mine.opening;
  if (result.kind === 'open') void result.client.closed.then(() => release(mine));
  else release(mine);
  return result;
}

/** Closes the client, unless it belongs to this account. Its data stays. */
export async function closeClient(except: string | null): Promise<void> {
  const mine = held;
  if (mine === null || mine.scope === except) return;
  release(mine);
  const result = await mine.opening;
  if (result.kind === 'open') await result.client.close();
}

/** For a sign-out. Only this tab: another one stops when it is asked to let go. */
export function pauseSending(isPaused: boolean): void {
  void held?.opening.then((result) => {
    if (result.kind === 'open') result.client.pauseSending(isPaused);
  });
}
