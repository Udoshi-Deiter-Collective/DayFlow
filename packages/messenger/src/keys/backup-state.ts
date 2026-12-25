import {
  ClientEvent,
  EventStatus,
  type MatrixClient,
  MatrixError,
  Method,
  RoomEvent,
  SyncState,
} from 'matrix-js-sdk';
import { type CryptoApi, CryptoEvent } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { BackupState, Readable } from '../contract.js';
import { createObservable } from '../observable.js';
import { askForBackup } from './server-answers.js';

export interface BackupFacts {
  readonly isOnline: boolean;
  /** Everything that waited for this device on the server has arrived in this session. */
  readonly hasCaughtUp: boolean;
  /** The version on the server; null: certainly none; undefined: no answer. */
  readonly onServer: string | null | undefined;
  /** The version that this device sends its keys to. */
  readonly inUse: string | null;
  /** The SDK has found nothing more to upload for this version. */
  readonly hasNothingLeft: boolean;
  /** Keys that have come since, and are not known to be in the backup. */
  readonly waiting: number;
  readonly isFailing: boolean;
}

export function backupState(facts: BackupFacts): BackupState {
  if (facts.onServer === null) return 'none';
  if (facts.onServer === undefined || !facts.hasCaughtUp) return 'unknown';
  if (!facts.isOnline || facts.isFailing) return 'paused';
  if (facts.inUse !== facts.onServer) return 'unknown';
  return facts.waiting > 0 || !facts.hasNothingLeft ? 'running' : 'complete';
}

/** The ID of a message key and of its room. */
export type SessionId = readonly [roomId: string, sessionId: string];

export interface BackupWatch {
  readonly state: Readable<BackupState>;
  /** Around the SDK's network function: the SDK reports no failed upload (D-33). */
  watch(fetchFn: typeof fetch): typeof fetch;
  start(matrix: MatrixClient, crypto: CryptoApi, stopped: AbortSignal): void;
  /** Asks the server again which backup there is. */
  refresh(): Promise<void>;
  /** Runs `add`, which puts these keys into the store. They count until they are in the backup. */
  whileAdding<T>(sessions: readonly SessionId[], add: () => Promise<T>): Promise<T>;
}

const ASK_AGAIN_MS = 5_000;
/** The SDK waits up to 10 seconds before it uploads. */
const CHECK_AFTER_MS = 15_000;
/** One request each, so only for the few that messages bring. */
const CHECKED_AT_ONCE = 20;
const ONLINE: ReadonlySet<SyncState | null> = new Set([
  SyncState.Prepared,
  SyncState.Syncing,
  SyncState.Catchup,
]);

const idOf = ([roomId, sessionId]: SessionId): string => JSON.stringify([roomId, sessionId]);

function uploadedSessions(body: unknown): readonly SessionId[] {
  if (typeof body !== 'string') return [];
  const { rooms } = JSON.parse(body) as {
    readonly rooms?: Readonly<Record<string, { readonly sessions?: object }>>;
  };
  return Object.entries(rooms ?? {}).flatMap(([roomId, { sessions }]) =>
    Object.keys(sessions ?? {}).map((sessionId) => [roomId, sessionId] as const),
  );
}

export function createBackupWatch(): BackupWatch {
  const state = createObservable<BackupState>('unknown');
  /** False while a key may not be in the store yet: then "nothing left" says nothing about it. */
  let waiting: ReadonlyMap<string, boolean> = new Map();
  let stored: ReadonlySet<string> = new Set();
  let facts: BackupFacts = {
    isOnline: false,
    hasCaughtUp: false,
    onServer: undefined,
    inUse: null,
    hasNothingLeft: false,
    waiting: 0,
    isFailing: false,
  };
  let refresh: BackupWatch['refresh'] = async () => undefined;
  let check: (session: SessionId) => void = () => undefined;

  const update = (change: Partial<BackupFacts>): void => {
    facts = { ...facts, ...change, waiting: waiting.size };
    state.set(backupState(facts));
  };
  const expect = (sessions: readonly SessionId[], isInStore: boolean): void => {
    const added = sessions.map(idOf).filter((id) => !stored.has(id));
    waiting = new Map([...waiting, ...added.map((id) => [id, isInStore] as const)]);
    update({});
  };
  const arrived = (sessions: readonly SessionId[]): void => {
    const ids = new Set(sessions.map(idOf));
    stored = new Set([...stored, ...ids]);
    waiting = new Map([...waiting].filter(([id]) => !ids.has(id)));
    update({});
  };

  return {
    state,
    refresh: () => refresh(),
    watch: (fetchFn) => async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : input).pathname;
      if (init?.method !== 'PUT' || !path.endsWith('/room_keys/keys')) return fetchFn(input, init);
      const response = await fetchFn(input, init).catch((error: unknown) => {
        update({ isFailing: true });
        throw error;
      });
      if (response.ok) arrived(uploadedSessions(init.body));
      update({ isFailing: !response.ok });
      return response;
    },
    whileAdding: async (sessions, add) => {
      expect(sessions, false);
      try {
        return await add();
      } finally {
        const ids = new Set(sessions.map(idOf));
        waiting = new Map([...waiting].map(([id, isIn]) => [id, isIn || ids.has(id)]));
        update({});
      }
    },

    start: (matrix, crypto, stopped) => {
      const timers = new Set<ReturnType<typeof setTimeout>>();
      const later = (use: () => void, ms: number): void => {
        if (stopped.aborted) return;
        const timer = setTimeout(() => {
          timers.delete(timer);
          use();
        }, ms);
        timers.add(timer);
      };
      stopped.addEventListener('abort', () => {
        for (const timer of timers) clearTimeout(timer);
        update({ isOnline: false, hasCaughtUp: false });
      });

      refresh = async () => {
        const inUse = await crypto.getActiveSessionBackupVersion().catch(() => null);
        const onServer = await askForBackup(matrix).then(
          (backup) => backup?.version ?? null,
          () => undefined,
        );
        if (stopped.aborted) return;
        if (inUse !== facts.inUse) update({ hasNothingLeft: false });
        update({ inUse, onServer });
        if (onServer === undefined) later(() => void refresh(), ASK_AGAIN_MS);
      };
      const isInBackup = async ([roomId, sessionId]: SessionId): Promise<boolean> => {
        const path = `/room_keys/keys/${encodeURIComponent(roomId)}/${encodeURIComponent(sessionId)}`;
        const version = facts.onServer;
        if (typeof version !== 'string') return false;
        return matrix.http.authedRequest(Method.Get, path, { version }).then(
          () => true,
          (error: unknown) => {
            if (error instanceof MatrixError) return false;
            throw error;
          },
        );
      };
      /** For a key that was in the backup before, there is no upload to wait for. */
      check = (session) => {
        if (!waiting.has(idOf(session)) || waiting.size > CHECKED_AT_ONCE) return;
        const again = (): void => later(() => check(session), CHECK_AFTER_MS);
        isInBackup(session).then((isIn) => (isIn ? arrived([session]) : again()), again);
      };
      const cameIn = (session: SessionId): void => {
        if (stored.has(idOf(session)) || waiting.has(idOf(session))) return;
        expect([session], true);
        check(session);
      };

      matrix.on(ClientEvent.Sync, (syncState, _before, data) => {
        const isOnline = ONLINE.has(syncState);
        // The SDK says "catching up" until an answer brings no more messages for this device.
        const hasCaughtUp =
          facts.hasCaughtUp || (syncState === SyncState.Syncing && data?.catchingUp !== true);
        update({ isOnline, hasCaughtUp });
        if (isOnline && facts.onServer === undefined) void refresh();
      });
      matrix.on(ClientEvent.ReceivedToDeviceMessage, ({ message }) => {
        const { room_id: roomId, session_id: sessionId } = message.content;
        if (message.type !== 'm.room_key') return;
        if (typeof roomId === 'string' && typeof sessionId === 'string')
          cameIn([roomId, sessionId]);
      });
      matrix.on(RoomEvent.LocalEchoUpdated, (event) => {
        const sessionId: unknown = event.getWireContent()['session_id'];
        const roomId = event.getRoomId();
        if (event.status !== EventStatus.SENT && event.status !== null) return;
        if (roomId !== undefined && typeof sessionId === 'string') cameIn([roomId, sessionId]);
      });
      matrix.on(CryptoEvent.KeyBackupStatus, () => void refresh());
      matrix.on(CryptoEvent.KeyBackupFailed, () => void refresh());
      matrix.on(CryptoEvent.KeyBackupSessionsRemaining, (left) => {
        if (left > 0) return update({ hasNothingLeft: false });
        // The SDK also says so when it has no backup in use.
        void crypto.getActiveSessionBackupVersion().then(
          (version) => {
            if (version === null) return;
            waiting = new Map([...waiting].filter(([, isInStore]) => !isInStore));
            update({ inUse: version, hasNothingLeft: true });
            return refresh();
          },
          () => undefined,
        );
      });
    },
  };
}
