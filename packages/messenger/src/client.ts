import {
  ClientEvent,
  createClient,
  type MatrixClient,
  MatrixScheduler,
  MemoryStore,
  preloadRustCrypto,
} from 'matrix-js-sdk';
import { OnlySignedDevicesIsolationMode } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { createCallSignalling } from './calls/signalling.js';
import { type ChatStore, openChatStore } from './chat/chat-store.js';
import type {
  MessengerClient,
  MessengerOptions,
  OpenResult,
  RelaySession,
  SendBlock,
} from './contract.js';
import { MessengerError } from './errors.js';
import { createBackupWatch } from './keys/backup-state.js';
import { createKeyRing } from './keys/key-ring.js';
import { createKeys } from './keys/keys.js';
import { readOldStore } from './keys/old-store.js';
import { createRescue } from './keys/rescue.js';
import { chatDatabase, deleteDatabases, existingDatabases } from './local/databases.js';
import { KEPT_AFTER_END_MS, type OwnerState, openOwnerState } from './local/local-state.js';
import type { StoredDevice } from './local/records.js';
import { createObservable } from './observable.js';
import { createPush } from './push.js';
import { createConversations } from './rooms/conversations.js';
import { createFileTransfer } from './rooms/file-transfer.js';
import { askRelay } from './session/ask-relay.js';
import { createIdentityGate } from './session/identity-gate.js';
import { createMatrixFetch } from './session/matrix-fetch.js';
import { takeOwnership } from './session/owner-lock.js';
import { silenceGlobalLoggers, silentLogger } from './session/silent-loggers.js';
import { onLetGo } from './session/tab-channel.js';
import { createTokenKeeper, type SessionEnd } from './session/token-keeper.js';
import { createComparisons, EMOJI_METHOD } from './trust/emoji.js';
import { createOwnDevices } from './trust/own-devices.js';

/** When to look at this device again after a comparison confirmed it. */
const AFTER_CONFIRMED_MS = [0, 2_000, 5_000, 10_000, 20_000];

export { MessengerError, type MessengerErrorCode } from './errors.js';

/** What `createMessengerClient` can do so far. Later plans add the other groups of the contract. */
export type OpenedClient = Pick<
  MessengerClient,
  | 'backup'
  | 'calls'
  | 'closed'
  | 'close'
  | 'conversations'
  | 'keys'
  | 'pauseSending'
  | 'push'
  | 'trust'
  | 'unsent'
  | 'wipe'
>;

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

  let result: OpenResult<OpenedClient> | null = null;
  let isAskedToLetGo = false;
  const stopListening = onLetGo(options.accountScope, () => {
    isAskedToLetGo = true;
    if (result?.kind === 'open') void result.client.close().catch(() => undefined);
  });
  try {
    result = await open(options, ownership.release);
  } catch {
    // The cause may hold IDs, so it stays here.
    result = { kind: 'unavailable' };
  }
  if (result.kind !== 'open') {
    stopListening();
    await ownership.release();
    return result;
  }
  void result.client.closed.then(stopListening);
  if (isAskedToLetGo) await result.client.close();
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

  const running = await start(options, local, session).catch(async (error: unknown) => {
    if (!(error instanceof UnreadableStore)) throw error;
    // Damaged, or its key is another (plan 04). It stays as a kept store, so that the rescue can try
    // it and say what was lost. Nothing is deleted here.
    const fresh = await newDevice(options, local);
    return fresh === null ? null : start(options, local, fresh);
  });
  if (running === null) return { kind: 'unavailable' };
  await local.setNote(true);
  return { kind: 'open', client: lifecycle(running, options, local, release) };
}

/** A store that existed before and does not open now. A new device has nothing that could fail so. */
class UnreadableStore extends Error {}

/** A device beside the one whose store cannot be opened. Null: no answer; nothing changed. */
async function newDevice(
  { relay, accountScope: scope }: MessengerOptions,
  local: OwnerState,
): Promise<RelaySession | null> {
  const answer = await askRelay(relay, null);
  if (answer.kind !== 'session') return null;
  const { userId, deviceId } = answer.session;
  await local.addDevice(scope, userId, deviceId);
  return answer.session;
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
  try {
    await local.wipe(scope);
    // The app says why messages are gone (G4). The note names nobody.
    await local.setNote(true);
  } catch {
    // What could not be deleted now is due at the next `expire`.
    await local.markEnded(scope, now() - KEPT_AFTER_END_MS);
  }
}

interface Running
  extends Pick<
    OpenedClient,
    'backup' | 'calls' | 'conversations' | 'keys' | 'pauseSending' | 'push' | 'trust' | 'unsent'
  > {
  readonly sessionEnd: Promise<SessionEnd>;
  /** Stops syncing, closes the encryption store and forgets the tokens. */
  readonly stop: () => void;
}

/** Rejects if the client stops before. */
function firstSync(matrix: MatrixClient, stopped: AbortSignal): Promise<void> {
  const synced = new Promise<void>((resolve, reject) => {
    const look = (): void => {
      if (!matrix.isInitialSyncComplete()) return;
      matrix.off(ClientEvent.Sync, look);
      resolve();
    };
    matrix.on(ClientEvent.Sync, look);
    stopped.addEventListener('abort', () => reject(new MessengerError('no_answer')));
  });
  synced.catch(() => undefined);
  return synced;
}

/**
 * Opens what this device keeps of its chats. After a mismatch, what was not sent yet comes over from
 * the store before, which is emptied at once, so that nothing can come over twice.
 */
async function openChat(
  local: OwnerState,
  scope: string,
  deviceId: string,
  storageKey: Uint8Array<ArrayBuffer>,
): Promise<ChatStore> {
  const { prefix = '' } = (await local.current(scope)) ?? {};
  const chat = await openChatStore(chatDatabase(prefix), storageKey);
  try {
    const existing = await existingDatabases();
    for (const old of [...(await local.kept(scope))].reverse()) {
      const name = chatDatabase(old.prefix);
      if (old.deviceId === deviceId || !existing.has(name)) continue;
      const oldKey = await local.storageKey(scope, old.deviceId).catch(() => null);
      // Without its key nobody can read it. It stays, and goes with its store.
      if (oldKey === null) continue;
      const before = await openChatStore(name, oldKey);
      try {
        await chat.adopt(before.records());
        await before.clear();
      } finally {
        before.close();
      }
      // It is empty. If it stays, it goes with its store.
      await deleteDatabases([name]).catch(() => undefined);
    }
    return chat;
  } catch (error) {
    chat.close();
    throw error;
  }
}

async function start(
  { relay, now, accountScope: scope }: MessengerOptions,
  local: OwnerState,
  session: RelaySession,
): Promise<Running> {
  const { homeserverUrl: baseUrl, userId, deviceId, accessToken } = session;
  const hadStore = await local.holdsStore(scope);
  const unreadable = (error: unknown): never => {
    throw hadStore ? new UnreadableStore() : error;
  };
  const storageKey = await local.storageKey(scope, deviceId).catch(unreadable);
  const stopping = new AbortController();
  const backup = createBackupWatch();

  let onEnd: (end: SessionEnd) => void = () => undefined;
  const sessionEnd = new Promise<SessionEnd>((resolve) => {
    onEnd = resolve;
  });
  let matrix: MatrixClient | undefined;
  let chat: ChatStore | undefined;
  const tokens = createTokenKeeper({
    session,
    relay,
    now,
    onToken: (token) => matrix?.setAccessToken(token),
    onEnd,
  });
  const gate = createIdentityGate(relay);
  const ring = createKeyRing(() => {
    if (matrix === undefined) throw new MessengerError('no_encryption');
    return matrix;
  });
  const stop = (): void => {
    stopping.abort();
    tokens.stop();
    chat?.close();
    if (matrix === undefined) return;
    matrix.stopClient();
    matrix.setAccessToken('');
  };
  try {
    matrix = createClient({
      baseUrl,
      userId,
      deviceId,
      accessToken,
      fetchFn: backup.watch(createMatrixFetch(baseUrl, tokens, stopping.signal, gate)),
      logger: silentLogger,
      disableVoip: true,
      // Our outbox repeats, because it also does so after the browser was closed.
      scheduler: new MatrixScheduler(() => -1),
      // In memory: the SDK's own store on disk is not encrypted (D-08).
      store: new MemoryStore(),
      cryptoCallbacks: ring.callbacks,
      // Emoji only: no QR code, and nothing that the screens do not explain (D-21).
      verificationMethods: [EMOJI_METHOD],
    });
    await matrix
      .initRustCrypto({ cryptoDatabasePrefix: `dayflow-messenger-${deviceId}`, storageKey })
      .catch(unreadable);
    // Before the first sync: keys go only to devices that their owner confirmed (D-20).
    const crypto = matrix.getCrypto();
    if (crypto === undefined) throw new MessengerError('no_encryption');
    crypto.setDeviceIsolationMode(new OnlySignedDevicesIsolationMode());
    const stopped = stopping.signal;
    const whenSynced = firstSync(matrix, stopped);
    backup.start(matrix, crypto, stopped);
    const rescue = createRescue({
      ...{ crypto, backup, stopped },
      kept: () => local.kept(scope),
      readStore: async (old) => readOldStore(old, await local.storageKey(scope, old.deviceId)),
      deleteStore: (id) => local.deleteKept(scope, id),
    });
    const { keys, ownBlock, lookAgain } = createKeys({
      ...{ matrix, crypto, ring, gate, local, scope, now, stopped, whenSynced, rescue },
      backupState: backup.state,
    });
    const block = createObservable<SendBlock | null>(ownBlock.getSnapshot());
    let isPaused = false;
    const updateBlock = (): void => block.set(isPaused ? 'signing_out' : ownBlock.getSnapshot());
    ownBlock.subscribe(updateBlock);
    const pauseSending = (next: boolean): void => {
      isPaused = next;
      updateBlock();
    };
    chat = await openChat(local, scope, deviceId, storageKey);
    const serverName = userId.slice(userId.indexOf(':') + 1);
    const files = createFileTransfer({ homeserverUrl: baseUrl, serverName, tokens, stopped });
    const {
      conversations,
      trust: people,
      unsent,
    } = createConversations({
      ...{ matrix, now, ownBlock: block, chat, relay, files, stopped },
    });
    const comparisons = createComparisons({
      ...{ matrix, crypto, stopped },
      // The keys of the identity reach a newly confirmed device a moment after the confirmation.
      onConfirmed: () => {
        for (const ms of AFTER_CONFIRMED_MS) setTimeout(lookAgain, ms);
      },
    });
    const trust = { ...people, ...comparisons, ownDevices: createOwnDevices({ matrix, crypto }) };
    const calls = createCallSignalling({ matrix, crypto, stopped });
    await matrix.startClient({ initialSyncLimit: 30 });
    const push = createPush(matrix);
    return {
      ...{ backup: backup.state, calls, conversations, keys, pauseSending, push, trust, unsent },
      ...{ sessionEnd, stop },
    };
  } catch (error) {
    stop();
    throw error;
  }
}

function lifecycle(
  {
    backup,
    calls,
    conversations,
    keys,
    pauseSending,
    push,
    trust,
    unsent,
    sessionEnd,
    stop,
  }: Running,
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
      stop();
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
    backup,
    calls,
    conversations,
    keys,
    push,
    trust,
    unsent,
    pauseSending,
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
