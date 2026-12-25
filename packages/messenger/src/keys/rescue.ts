import type { IMegolmSessionData } from 'matrix-js-sdk/lib/@types/crypto.js';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { BackupState, Readable, RescueResult } from '../contract.js';
import { MessengerError } from '../errors.js';
import type { StoredDevice } from '../local/records.js';
import { createObservable } from '../observable.js';
import type { BackupWatch, SessionId } from './backup-state.js';

/** How long the backup may be anything but "running" or "complete" before the rescue pauses. */
const PATIENCE_MS = 30_000;

/** Where a message key starts: it opens this message and all later ones. */
function firstIndex({ session_key: key }: IMegolmSessionData): number {
  const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
    c.charCodeAt(0),
  );
  return new DataView(bytes.buffer).getUint32(1);
}
const idOf = (data: IMegolmSessionData): SessionId => [data.room_id, data.session_id];

/** The keys of `wanted` that `held` lacks, or has only from a later message on. */
export function missingFrom(
  held: readonly IMegolmSessionData[],
  wanted: readonly IMegolmSessionData[],
): readonly IMegolmSessionData[] {
  const starts = new Map(held.map((data) => [idOf(data).join(' '), firstIndex(data)]));
  return wanted.filter((data) => {
    const start = starts.get(idOf(data).join(' '));
    return start === undefined || start > firstIndex(data);
  });
}

/** Resolves once the backup is complete. Rejects if it does not get there by itself. */
export function untilBackedUp(state: Readable<BackupState>, stopped: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = (): void => undefined;
    const end = (settle: () => void): void => {
      clearTimeout(timer);
      unsubscribe();
      stopped.removeEventListener('abort', giveUp);
      settle();
    };
    const giveUp = (): void => end(() => reject(new MessengerError('no_answer')));
    const look = (): void => {
      const now = state.getSnapshot();
      if (now === 'complete') {
        end(resolve);
      } else if (now === 'running') {
        clearTimeout(timer);
        timer = undefined;
      } else {
        timer ??= setTimeout(giveUp, PATIENCE_MS);
      }
    };
    unsubscribe = state.subscribe(look);
    stopped.addEventListener('abort', giveUp);
    if (stopped.aborted) giveUp();
    else look();
  });
}

export interface RescueDeps {
  readonly crypto: CryptoApi;
  readonly backup: Pick<BackupWatch, 'state' | 'whileAdding' | 'refresh'>;
  readonly stopped: AbortSignal;
  /** Oldest first. */
  readonly kept: () => Promise<readonly StoredDevice[]>;
  /** Every message key of a kept store, in memory only. Rejects if the store cannot be opened. */
  readonly readStore: (device: StoredDevice) => Promise<readonly IMegolmSessionData[]>;
  /** Deletes a kept store, never the one in use. */
  readonly deleteStore: (deviceId: string) => Promise<void>;
}

export interface Rescue {
  /** Rejects without a connection; then nothing is decided and it can be repeated. */
  run(): Promise<RescueResult>;
  settle(): Promise<void>;
  readonly hasKeptStore: Readable<boolean>;
}

export function createRescue(deps: RescueDeps): Rescue {
  const { crypto, backup, stopped, kept, readStore, deleteStore } = deps;
  const hasKeptStore = createObservable(false);
  /** Stores whose result was reported in this session. Only these may be deleted. */
  let settled: ReadonlySet<string> = new Set();
  const look = async (): Promise<void> => hasKeptStore.set((await kept()).length > 0);
  void look().catch(() => undefined);

  /** Whether every message key of the store is in this device now. */
  const bringOver = async (device: StoredDevice): Promise<boolean> => {
    const old = await readStore(device).catch(() => null);
    if (old === null) return false;
    const missing = missingFrom(await crypto.exportRoomKeys(), old);
    if (missing.length === 0) return true;
    const sessions = missing.map(idOf);
    await backup.whileAdding(sessions, () => crypto.importRoomKeys([...missing]));
    return missingFrom(await crypto.exportRoomKeys(), old).length === 0;
  };

  return {
    hasKeptStore,
    run: async () => {
      const stores = await kept();
      if (stores.length === 0) return 'nothing_to_do';
      let areAllHere = true;
      for (const device of stores) {
        if (stopped.aborted) throw new MessengerError('no_answer');
        areAllHere = (await bringOver(device)) && areAllHere;
      }
      await backup.refresh();
      await untilBackedUp(backup.state, stopped);
      settled = new Set([...settled, ...stores.map(({ deviceId }) => deviceId)]);
      return areAllHere ? 'saved' : 'some_lost';
    },
    settle: async () => {
      for (const { deviceId } of await kept()) {
        if (settled.has(deviceId)) await deleteStore(deviceId);
      }
      await look();
    },
  };
}
