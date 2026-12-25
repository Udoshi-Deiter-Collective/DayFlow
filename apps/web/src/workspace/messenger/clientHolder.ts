import type {
  KeyPath,
  MessengerClient,
  MessengerKeys,
  OpenResult,
  RelayPort,
} from '@dayflow/messenger';
import type { KeySession } from './keySession';
import { loadMessenger } from './loadMessenger';
import { createObservable } from './observable';

/**
 * The one open client of this tab. It outlives the dialog, so that a setup, a restore or a backup
 * goes on after closing it.
 */

/** What the package can do with keys before starting again exists. */
export type AppKeys = Pick<
  MessengerKeys,
  'inspect' | 'prepare' | 'settleKeptStores' | 'hasKeptStore'
> & {
  run(
    path: Extract<KeyPath, { readonly kind: 'setup' | 'finish' }>,
    key: Parameters<MessengerKeys['run']>[1],
    onStep: Parameters<MessengerKeys['run']>[2],
  ): ReturnType<MessengerKeys['run']>;
};
export interface AppClient extends Pick<MessengerClient, 'close' | 'closed' | 'wipe'> {
  readonly keys: AppKeys | null;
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

const release = (mine: Held): void => {
  if (held !== mine) return;
  held = null;
  keySession.getSnapshot()?.stop();
  keySession.set(null);
};

async function create(accountScope: string, relay: RelayPort): Promise<OpenResult<AppClient>> {
  loadStep.set('downloading');
  const messenger = await loadMessenger();
  const result = await messenger.createMessengerClient({
    accountScope,
    relay,
    now: Date.now,
    onStep: (step) => loadStep.set(step),
  });
  if (result.kind !== 'open') return result;
  const { client } = result;
  // The package gets its keys with plan 03-07; until then nothing can be found out about them.
  const keys = 'keys' in client ? (client.keys as AppKeys) : null;
  return {
    kind: 'open',
    client: {
      keys,
      closed: client.closed,
      close: () => client.close(),
      wipe: () => client.wipe(),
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
