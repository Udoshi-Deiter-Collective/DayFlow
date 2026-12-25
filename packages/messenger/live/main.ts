import { MatrixClient, MatrixError, Method } from 'matrix-js-sdk';
import type { RoomMessageEventContent } from 'matrix-js-sdk/lib/@types/events.js';
import { AllDevicesIsolationMode } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { createMessengerClient, MessengerError, type OpenedClient } from '../src/client.js';
import type {
  BackupState,
  KeyDraft,
  PersonName,
  RelayPort,
  RelaySession,
  SessionResult,
} from '../src/contract.js';
import { isCertainEnd, openLocalState, readSessionAnswer } from '../src/local/index.js';
import type { Lab, LabFile } from './lab.js';
import { deleteDatabase, deleteEncryptionStores, storedNames, storedText } from './stored.js';

declare global {
  interface Window {
    messengerLab: Lab;
    /** Set by the test: people have an address each, as behind the real proxy. */
    messengerAddress?: string;
  }
}

let accessToken: string | null = null;
let session: RelaySession | null = null;
let client: OpenedClient | null = null;
let whenFree: Promise<void> | null = null;
let draft: KeyDraft | null = null;
let backupStates: readonly BackupState[] = [];
let clockOffset = 0;
const now = (): number => Date.now() + clockOffset;

const ask = (path: string, body?: unknown): Promise<Response> =>
  fetch(`/v1/${path}`, {
    method: 'POST',
    headers: {
      'x-forwarded-for': window.messengerAddress ?? '127.0.0.1',
      ...(accessToken === null ? {} : { authorization: `Bearer ${accessToken}` }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** Null: signed in again. Otherwise the answer that ended the sign-in. */
async function refresh(): Promise<{ readonly status: number; readonly body: unknown } | null> {
  accessToken = null;
  const response = await ask('auth/refresh');
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) return { status: response.status, body };
  accessToken = (body as { readonly accessToken: string }).accessToken;
  return null;
}

async function openSession(resumeDeviceId: string | null): Promise<SessionResult> {
  const askOnce = async (): Promise<readonly [number, unknown]> => {
    const response = await ask(
      'messenger/session',
      resumeDeviceId === null ? undefined : { resumeDeviceId },
    );
    return [response.status, await response.json().catch(() => null)];
  };
  let [status, body] = await askOnce();
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  if (status === 401 && (code === 'INVALID_TOKEN' || code === 'UNAUTHORIZED')) {
    const ended = await refresh();
    if (ended !== null) return readSessionAnswer(ended.status, ended.body);
    [status, body] = await askOnce();
  }
  const result = readSessionAnswer(status, body);
  if (result.kind === 'session') session = result.session;
  return result;
}

/** The SDK's own client, which the package hides. Only a modified client could use it. */
let sdk: MatrixClient | null = null;
const startClient = MatrixClient.prototype.startClient;
MatrixClient.prototype.startClient = function (...args) {
  sdk = this;
  return startClient.apply(this, args);
};
const modified = (): MatrixClient => {
  if (sdk === null) throw new Error('not open');
  return sdk;
};

/** Parts of the SDK that have no public name. */
interface Inside {
  getOlmMachineOrThrow(): {
    readonly userId: { readonly constructor: new (id: string) => unknown };
    getIdentity(userId: unknown): Promise<{ verify(): Promise<unknown> }>;
  };
  readonly outgoingRequestProcessor: { makeOutgoingRequest(request: unknown): Promise<void> };
}
const statusOf = (request: Promise<unknown>): Promise<number> =>
  request.then(
    () => 200,
    (error: unknown) => (error instanceof MatrixError ? (error.httpStatus ?? 0) : 0),
  );

async function groupNames(roomId: string): Promise<readonly PersonName[] | null> {
  const response = await ask('messenger/names', { roomId });
  if (!response.ok) return null;
  return ((await response.json()) as { readonly people: readonly PersonName[] }).people;
}

/** The same bytes for the same seed, in every browser. */
function madeFile({
  size,
  seed,
  head,
}: Pick<LabFile, 'size' | 'seed' | 'head'>): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  const words = new Uint32Array(bytes.buffer, 0, size >>> 2);
  let x = seed | 1;
  for (let i = 0; i < words.length; i += 1) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    words[i] = x;
  }
  bytes.set(new TextEncoder().encode(head).subarray(0, size));
  return bytes;
}
const hashOf = async (bytes: BufferSource): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
let fileSteps: readonly string[] = [];
let fileStop = new AbortController();

const relay: RelayPort = { openSession, groupNames, bindIdentityReset: async () => false };

const opened = (): OpenedClient => {
  if (client === null) throw new Error('not open');
  return client;
};
/** The one conversation, message or key that a test asks for without knowing more. */
const codeOf = (error: unknown): string =>
  error instanceof MessengerError ? error.code : 'unknown error';

window.messengerLab = {
  open: async (scope) => {
    const local = openLocalState(now);
    await local.expire(now());
    const ended = await refresh().catch(() => ({ status: 0, body: null }));
    if (ended !== null) {
      const code = (ended.body as { error?: { code?: string } } | null)?.error?.code ?? '';
      if (ended.status !== 401) return 'unreachable';
      if (isCertainEnd(code)) {
        await local.wipe(scope);
        await local.setNote(true);
      } else {
        await local.markEnded(scope, now());
      }
      return `signed out: ${code}`;
    }
    const result = await createMessengerClient({ accountScope: scope, relay, now });
    if (result.kind === 'open') {
      client = result.client;
      const { backup } = client;
      const note = (): void => {
        backupStates = [...backupStates, backup.getSnapshot()];
      };
      backupStates = [];
      note();
      backup.subscribe(note);
    }
    if (result.kind === 'other_tab') whenFree = result.whenFree;
    return result.kind;
  },
  waitForOtherTab: async () => whenFree ?? undefined,
  closed: () => opened().closed,
  close: () => opened().close(),
  ids: () => ({ userId: session?.userId ?? '', deviceId: session?.deviceId ?? '' }),

  conversations: () => opened().conversations.list.getSnapshot(),
  timeline: (roomId) => opened().conversations.timeline(roomId).getSnapshot(),
  createDirect: (userId) => opened().conversations.createDirect(userId),
  join: (roomId) => opened().conversations.join(roomId),
  send: (roomId, text) => opened().conversations.send(roomId, { kind: 'text', text }).catch(codeOf),
  sendContent: (roomId, content) => opened().conversations.send(roomId, content).catch(codeOf),
  sendFile: (roomId, made) => {
    fileStop = new AbortController();
    const file = new File([madeFile(made)], made.name, { type: made.type });
    return opened()
      .conversations.sendFile(
        roomId,
        { file, name: made.name, text: made.text },
        (step, percent) => {
          fileSteps = [...fileSteps, `${step} ${percent}`];
        },
        fileStop.signal,
      )
      .catch(codeOf);
  },
  fileSteps: () => fileSteps,
  stopFile: () => fileStop.abort(),
  openFile: async (roomId, eventId) => {
    try {
      const never = new AbortController().signal;
      const blob = await opened().conversations.openFile(roomId, eventId, () => undefined, never);
      return { size: blob.size, type: blob.type, sha256: await hashOf(await blob.arrayBuffer()) };
    } catch (error) {
      return codeOf(error);
    }
  },
  hashOfFile: async (made) => hashOf(madeFile(made)),
  retry: (key) => opened().conversations.retry(key),
  react: (roomId, eventId, reaction) => opened().conversations.react(roomId, eventId, reaction),
  deleteForEveryone: (roomId, eventId) =>
    opened()
      .conversations.deleteForEveryone(roomId, eventId)
      .then(() => 'done', codeOf),
  showEarlier: (roomId) => opened().conversations.showEarlier(roomId),
  markRead: (roomId) => opened().conversations.markRead(roomId),
  readMarks: () => opened().conversations.readMarks.getSnapshot(),
  setReadMarks: (on) => opened().conversations.setReadMarks(on),

  nothingToAnswer: (roomId) => opened().conversations.nothingToAnswer(roomId),
  createGroup: (name, userIds) => opened().conversations.createGroup(name, userIds),
  invite: (roomId, userId) => opened().conversations.invite(roomId, userId),
  removeFromGroup: (roomId, userId) =>
    opened()
      .conversations.removeFromGroup(roomId, userId)
      .then(() => 'done', codeOf),
  leave: (roomId) => opened().conversations.leave(roomId),
  hide: (roomIds) => opened().conversations.hide(roomIds),
  names: () => opened().conversations.names.getSnapshot(),
  draft: (roomId) => opened().conversations.draft(roomId),
  setDraft: (roomId, text) => opened().conversations.setDraft(roomId, text),
  person: (userId) => opened().trust.person(userId).getSnapshot(),
  sendWithoutChecking: (userId) => opened().trust.sendWithoutChecking(userId),

  trustEveryDevice: () => {
    modified().getCrypto()?.setDeviceIsolationMode(new AllDevicesIsolationMode(false));
  },
  confirmPerson: async (userId) => {
    const inside = modified().getCrypto() as unknown as Inside;
    const machine = inside.getOlmMachineOrThrow();
    const identity = await machine.getIdentity(new machine.userId.constructor(userId));
    await inside.outgoingRequestProcessor.makeOutgoingRequest(await identity.verify());
    await opened().trust.person(userId);
  },
  replaceIdentity: async () => {
    await modified()
      .getCrypto()
      ?.bootstrapCrossSigning({
        setupNewCrossSigning: true,
        authUploadDeviceSigningKeys: async (upload) => void (await upload(null)),
      });
  },
  kickAnyway: (roomId, userId) => statusOf(modified().kick(roomId, userId)),
  sendAnything: async (roomId, content) => {
    await modified().sendMessage(roomId, content as RoomMessageEventContent);
  },
  redactAnything: async (roomId, eventId) => {
    const parts = ['rooms', roomId, 'redact', eventId, crypto.randomUUID()].map(encodeURIComponent);
    const path = `/${parts.join('/')}`;
    return statusOf(modified().http.authedRequest(Method.Put, path, undefined, {}));
  },

  inspect: () => opened().keys.inspect(),
  prepare: async () => {
    draft = await opened().keys.prepare();
    return draft.text;
  },
  confirm: (lastTwoGroups) => draft?.confirms(lastTwoGroups) ?? false,
  run: async (kind) => {
    if (draft === null) throw new Error('no key prepared');
    return opened().keys.run({ kind }, draft.prepared, () => undefined);
  },
  checkText: (text) => opened().keys.checkText(text),
  restore: (text) => opened().keys.restore(text, () => undefined),
  continueRestore: () => opened().keys.continueRestore(() => undefined),

  backupStates: () => backupStates,
  hasKeptStore: () => opened().keys.hasKeptStore.getSnapshot(),
  rescue: () => opened().keys.rescue().catch(codeOf),
  settleKeptStores: () => opened().keys.settleKeptStores(),

  moveClock: (ms) => {
    clockOffset += ms;
  },
  storedNames,
  deleteDatabase,
  storedText,
  deleteEncryptionStores,
};
