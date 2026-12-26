import type {
  MessengerClient,
  MessengerConversations,
  MessengerKeys,
  MessengerTrust,
  OpenResult,
  OwnDevice,
  PathResult,
  PersonName,
  Readable,
  RelayPort,
} from '@dayflow/messenger';
import type { Consequences } from './consequences';
import type { KeySession } from './keySession';
import { loadMessenger } from './loadMessenger';
import type { Mark } from './notices';
import { createObservable } from './observable';
import type { RestoreSession } from './restoreSession';
import type { StartAgainSession } from './startAgainSession';
import type { StoppedWait } from './waitView';

/**
 * The one open client of this tab. It outlives the dialog, so that a setup, a restore or a backup
 * goes on after closing it.
 */

/** The parts of the contract that the package may not have yet. Without them their screens say so. */
type Later = Partial<Pick<MessengerKeys, 'resume' | 'newKeyConditions'>>;
/** What the app uses of the package's keys. */
export type AppKeys = Pick<
  MessengerKeys,
  | 'inspect'
  | 'prepare'
  | 'run'
  | 'checkText'
  | 'restore'
  | 'continueRestore'
  | 'rescue'
  | 'settleKeptStores'
  | 'hasKeptStore'
> &
  Later;
export interface AppConversations extends MessengerConversations {
  /** By user ID: people in groups, also those seen before. For contacts the app has a fresher name. */
  readonly names: Readable<Readonly<Record<string, string>>>;
  rememberNames(names: readonly PersonName[]): Promise<void>;
}
/** The comparison of emoji, once the package has it. */
export type AppComparing = Pick<
  MessengerTrust,
  | 'compareWithPerson'
  | 'compareWithDevice'
  | 'comparison'
  | 'accept'
  | 'same'
  | 'different'
  | 'stop'
>;
/** A device of this person, as the package judges it. */
export type OwnDeviceTrust = Pick<OwnDevice, 'matrixDeviceId' | 'confirmed' | 'signed'>;
export type AppTrust = Pick<MessengerTrust, 'person' | 'sendWithoutChecking'> &
  Partial<AppComparing> & {
    /** Null: no fresh answer. Missing: the package can't say yet. */
    readonly ownDevices?: () => Promise<readonly OwnDeviceTrust[] | null>;
  };
/** Null: the package can't compare emoji yet. */
export function comparingOf(trust: AppTrust): AppComparing | null {
  const { compareWithPerson, compareWithDevice, comparison, accept, same, different, stop } = trust;
  if (
    compareWithPerson === undefined ||
    compareWithDevice === undefined ||
    comparison === undefined ||
    accept === undefined ||
    same === undefined ||
    different === undefined ||
    stop === undefined
  ) {
    return null;
  }
  return { compareWithPerson, compareWithDevice, comparison, accept, same, different, stop };
}
export interface AppClient
  extends Pick<
    MessengerClient,
    'backup' | 'calls' | 'close' | 'closed' | 'pauseSending' | 'unsent'
  > {
  readonly keys: AppKeys;
  readonly conversations: AppConversations;
  readonly trust: AppTrust;
  /** For alerts. Missing: the package can't say yet. */
  readonly push?: MessengerClient['push'];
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
/** Starting again, from L1 to the permission. It leads the key session that it shows. */
export const startAgainSession = createObservable<StartAgainSession | null>(null);
/** P1 was stopped with a new key saved. The next screen says what that try changed. */
export const stoppedTry = createObservable<Consequences['thisTry'] | null>(null);
/** A wait was stopped on W1. The next screen says once what that means. */
export const stoppedWait = createObservable<StoppedWait | null>(null);

/** The mark that messages were started again, as the relay last told it. Null: none, or not known. */
export const restartMark = createObservable<Mark | null>(null);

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
  const later: Pick<MessengerKeys, 'inspect' | 'run'> & Later = client.keys;
  const refused: PathResult = { kind: 'refused' };
  return {
    kind: 'open',
    client: {
      userId,
      calls: client.calls,
      keys: {
        ...client.keys,
        // A package from before these paths would take them for another one. Nothing runs then.
        run: (path, key, onStep) =>
          later.resume !== undefined || path.kind === 'setup' || path.kind === 'finish'
            ? later.run(path, key, onStep)
            : Promise.resolve(refused),
      },
      conversations: client.conversations,
      trust: client.trust,
      closed: client.closed,
      close: () => client.close(),
      backup: client.backup,
      unsent: client.unsent,
      pauseSending: (isPaused) => client.pauseSending(isPaused),
      push: client.push,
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
