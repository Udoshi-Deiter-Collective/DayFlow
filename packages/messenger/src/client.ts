import {
  createClient,
  type MatrixClient,
  MatrixScheduler,
  MemoryStore,
  preloadRustCrypto,
} from 'matrix-js-sdk';
import {
  type CryptoCallbacks,
  OnlySignedDevicesIsolationMode,
} from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { MessengerClient, MessengerOptions, OpenResult, RelaySession } from './contract.js';
import { KEPT_AFTER_END_MS, type OwnerState, openOwnerState } from './local/local-state.js';
import type { StoredDevice } from './local/records.js';
import { askRelay } from './session/ask-relay.js';
import { createMatrixFetch } from './session/matrix-fetch.js';
import { takeOwnership } from './session/owner-lock.js';
import { silenceGlobalLoggers, silentLogger } from './session/silent-loggers.js';
import { createTokenKeeper, type SessionEnd, type TokenKeeper } from './session/token-keeper.js';

export { MessengerError, type MessengerErrorCode } from './errors.js';

/** What `createMessengerClient` can do so far. Later plans add the other groups of the contract. */
export type OpenedClient = Pick<MessengerClient, 'closed' | 'close' | 'wipe'>;

/**
 * Without Web Locks two tabs could write to one encryption store, so there is no degraded mode
 * (D-07). Without the list of databases no deletion could be proved.
 */
const isSupported = (): boolean =>
  globalThis.navigator?.locks !== undefined &&
  typeof globalThis.indexedDB?.databases === 'function' &&
  globalThis.WebAssembly !== undefined;

/** Call it only while someone is signed in: it settles what other accounts left behind (D-33). */
export async function createMessengerClient(
  options: MessengerOptions,
): Promise<OpenResult<OpenedClient>> {
  if (!isSupported()) return { kind: 'unsupported' };
  const ownership = await takeOwnership(options.accountScope);
  if (ownership.kind !== 'owner') return ownership;

  let result: OpenResult<OpenedClient>;
  try {
    result = await open(options, ownership.release);
  } catch {
    // The cause may hold IDs, so it stays here.
    result = { kind: 'unavailable' };
  }
  if (result.kind !== 'open') await ownership.release();
  return result;
}

async function open(
  options: MessengerOptions,
  release: () => Promise<void>,
): Promise<OpenResult<OpenedClient>> {
  const { accountScope: scope, onStep, now } = options;
  silenceGlobalLoggers();
  onStep?.('opening');
  const local = openOwnerState(now);
  // A chosen sign-out was interrupted. It is finished before anything opens again (plan 26).
  if ((await local.signOutMark()) !== null) return { kind: 'unavailable' };
  await local.settleAfterSignIn(scope);
  await preloadRustCrypto();

  onStep?.('connecting');
  const session = await openSession(options, local);
  if (session === 'ended' || session === 'signed_out') {
    await settleEnd(local, options, session);
    return { kind: session };
  }
  if (session === null) return { kind: 'unavailable' };

  const running = await start(options, local, session);
  await local.setNote(true);
  return { kind: 'open', client: lifecycle(running, options, local, release) };
}

/** The device in use, if its store is still here. Deletes nothing but the entry of a lost store. */
async function usableDevice(local: OwnerState, scope: string): Promise<StoredDevice | null> {
  const device = await local.current(scope);
  if (device === null || (await local.holdsStore(scope))) return device;
  // The browser deleted the databases. The server knows this device's old keys, so its ID cannot be
  // used again. If only a part is gone, the entry stays, as a kept store.
  await local.forgetLostDevice(scope, device.deviceId).catch(() => undefined);
  return null;
}

/** Null: refused or no answer; nothing changed. */
async function openSession(
  { relay, accountScope: scope }: MessengerOptions,
  local: OwnerState,
): Promise<RelaySession | 'ended' | 'signed_out' | null> {
  const device = await usableDevice(local, scope);
  let answer = await askRelay(relay, device?.deviceId ?? null);
  let resumed = device;
  if (answer.kind === 'mismatch' && device !== null) {
    resumed = null;
    answer = await askRelay(relay, null);
  }
  if (answer.kind === 'ended' || answer.kind === 'signed_out') return answer.kind;
  if (answer.kind !== 'session') return null;

  const { userId, deviceId } = answer.session;
  if (resumed === null) await local.addDevice(scope, userId, deviceId);
  else if (resumed.deviceId !== deviceId || resumed.userId !== userId) return null;
  return answer.session;
}

/** Only a certain end deletes. Any other keeps the encrypted store for 7 days (D-33). */
async function settleEnd(
  local: OwnerState,
  { accountScope: scope, now }: MessengerOptions,
  end: 'ended' | 'signed_out',
): Promise<void> {
  if (end === 'signed_out') return local.markEnded(scope, now());
  // What could not be deleted now is due at the next `expire`.
  await local.wipe(scope).catch(() => local.markEnded(scope, now() - KEPT_AFTER_END_MS));
}

interface Running {
  readonly matrix: MatrixClient;
  readonly tokens: TokenKeeper;
  readonly sessionEnd: Promise<SessionEnd>;
}

async function start(
  { relay, now, accountScope: scope }: MessengerOptions,
  local: OwnerState,
  session: RelaySession,
): Promise<Running> {
  const { homeserverUrl: baseUrl, userId, deviceId, accessToken } = session;
  const storageKey = await local.storageKey(scope, deviceId);
  // Plan 06 fills these.
  const cryptoCallbacks: CryptoCallbacks = {};

  let onEnd: (end: SessionEnd) => void = () => undefined;
  const sessionEnd = new Promise<SessionEnd>((resolve) => {
    onEnd = resolve;
  });
  let matrix: MatrixClient | undefined;
  const tokens = createTokenKeeper({
    session,
    relay,
    now,
    onToken: (token) => matrix?.setAccessToken(token),
    onEnd,
  });
  try {
    matrix = createClient({
      baseUrl,
      userId,
      deviceId,
      accessToken,
      fetchFn: createMatrixFetch(baseUrl, tokens),
      logger: silentLogger,
      disableVoip: true,
      scheduler: new MatrixScheduler(),
      // In memory: the SDK's own store on disk is not encrypted (D-08).
      store: new MemoryStore(),
      cryptoCallbacks,
    });
    await matrix.initRustCrypto({
      cryptoDatabasePrefix: `dayflow-messenger-${deviceId}`,
      storageKey,
    });
    // Before the first sync: keys go only to devices that their owner confirmed (D-20).
    matrix.getCrypto()?.setDeviceIsolationMode(new OnlySignedDevicesIsolationMode());
    await matrix.startClient({ initialSyncLimit: 20 });
    return { matrix, tokens, sessionEnd };
  } catch (error) {
    stop(matrix, tokens);
    throw error;
  }
}

/** Stops syncing, closes the encryption store and forgets the tokens. */
function stop(matrix: MatrixClient | undefined, tokens: TokenKeeper): void {
  tokens.stop();
  if (matrix === undefined) return;
  matrix.stopClient();
  matrix.setAccessToken('');
}

function lifecycle(
  { matrix, tokens, sessionEnd }: Running,
  options: MessengerOptions,
  local: OwnerState,
  release: () => Promise<void>,
): OpenedClient {
  let report: (reason: Awaited<OpenedClient['closed']>) => void = () => undefined;
  const closed: OpenedClient['closed'] = new Promise((resolve) => {
    report = resolve;
  });

  let closing: Promise<void> | null = null;
  /** Stops once, whatever the reasons are. The lock goes last, after the local data is settled. */
  const finish = (
    reason: Awaited<OpenedClient['closed']>,
    settle: () => Promise<void> = async () => undefined,
  ): Promise<void> => {
    closing ??= (async () => {
      stop(matrix, tokens);
      try {
        await settle();
      } finally {
        await release();
        report(reason);
      }
    })();
    return closing;
  };

  void sessionEnd
    .then((end) =>
      finish(end, async () => {
        if (end === 'ended' || end === 'signed_out') await settleEnd(local, options, end);
      }),
    )
    .catch(() => undefined);

  return {
    closed,
    close: () => finish('closed'),
    wipe: async () => {
      const wipe = (): Promise<void> => local.wipe(options.accountScope);
      if (closing === null) return finish('closed', wipe);
      await closing.catch(() => undefined);
      return wipe();
    },
  };
}
