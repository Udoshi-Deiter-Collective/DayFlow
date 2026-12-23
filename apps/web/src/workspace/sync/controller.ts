/**
 * Runs encrypted sync for one account while its tab is open: decides whether this device can sync,
 * runs a sync when something changed or some time has passed, and carries out the dialog's choices.
 *
 * Each sync reads its state from storage again, so tabs of one browser need not talk to each other.
 */

import {
  createVault,
  DamagedError,
  openKeys,
  RewoundError,
  syncChanges,
  syncFiles,
  TooLargeError,
  takeReadable,
  unlockVault,
  type VaultKeys,
} from '@dayflow/sync';
import type { ContentClient } from '../../content-host/content-client';
import type { SyncReading } from '../../content-host/content-protocol';
import { RelayApiError } from '../api/relayClient';
import type { KeyStore } from './keyStore';
import { createLocalPort } from './localPort';
import type { VaultApi } from './remotePort';
import type { SyncProblem, SyncStatus } from './syncStatus';

export interface SyncControllerDeps {
  readonly scope: string;
  readonly content: Pick<ContentClient, 'request' | 'subscribe'>;
  readonly vaults: VaultApi;
  readonly keys: KeyStore;
  readonly readBytes: (id: string) => Promise<Blob | null>;
  /** Run alone among this browser's tabs. */
  readonly alone: <T>(work: () => Promise<T>) => Promise<T>;
  readonly visible: () => boolean;
  readonly now: () => number;
  readonly onStatus: (status: SyncStatus) => void;
}

/** `replace-anyway` accepts losing what only the old copy has. */
export type SetUpIntent = 'new' | 'replace' | 'replace-anyway';

/** Replacing the synced copy now could lose something that exists only there. */
export class LossError extends Error {
  override readonly name = 'LossError';
}

export interface SyncController {
  /** Look again now: the tab came back, the network did, or the user asked. */
  refresh(): Promise<void>;
  /**
   * Turn sync on, or replace the synced copy with this device's content under a new passphrase.
   * Rejects with `LossError` when the old copy may hold something this device could not get.
   */
  setUp(passphrase: string, recoveryCode: string, intent: SetUpIntent): Promise<void>;
  /** Start syncing this device. The user types the passphrase or the recovery code. */
  unlock(typed: string): Promise<void>;
  /** Stop on this device only. */
  stopHere(): Promise<void>;
  /** Delete the synced copy; content on devices stays. */
  deleteCopy(): Promise<void>;
  dispose(): void;
}

export const POLL_MS = 15_000;
export const AFTER_EDIT_MS = 2_000;
/** How often to ask again for a file that no device has uploaded yet. */
const MISSING_FILES_MS = 60_000;
/** How often to check otherwise: another device may have deleted a file that a page here still uses. */
export const ALL_FILES_MS = 10 * 60_000;
/** How often to look for a synced copy while this device is not syncing. */
const IDLE_CHECK_MS = 60_000;

const isStale = (err: unknown): boolean =>
  err instanceof RelayApiError && err.status === 409 && err.code === 'VAULT_CHANGED';

/** Something could not be uploaded. Downloads are complete, or still possible. */
const isUploadProblem = (err: unknown): boolean =>
  err instanceof TooLargeError || (err instanceof RelayApiError && err.code === 'SYNC_FULL');

const problemOf = (err: unknown): SyncProblem => {
  if (err instanceof DamagedError) return 'damaged';
  if (err instanceof TooLargeError) return 'too-large';
  if (err instanceof RelayApiError) return err.code === 'SYNC_FULL' ? 'full' : 'offline';
  // `fetch` reports a lost connection as TypeError, and an ended request as a DOMException.
  return err instanceof TypeError || err instanceof DOMException ? 'offline' : 'storage';
};

export const createSyncController = (deps: SyncControllerDeps): SyncController => {
  const { scope, content, vaults, keys } = deps;
  const request = content.request;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dueAt = 0;
  let opened: VaultKeys | null = null;
  let filesDue = true;
  let filesCheckedAt = 0;
  let missingFiles = 0;
  let idleCheckedAt = Number.NEGATIVE_INFINITY;
  let syncedAt: number | null = null;
  let running: Promise<void> | null = null;

  const report = (status: SyncStatus): void => {
    if (!disposed) deps.onStatus(status);
  };
  /** Never later than already planned, or steady typing would put sync off for ever. */
  const schedule = (ms: number): void => {
    const at = deps.now() + ms;
    if (disposed || (timer !== null && dueAt <= at)) return;
    if (timer !== null) clearTimeout(timer);
    dueAt = at;
    timer = setTimeout(() => {
      timer = null;
      if (deps.visible()) void refresh();
    }, ms);
  };

  const forget = async (): Promise<void> => {
    opened = null;
    syncedAt = null;
    missingFiles = 0;
    const state = await request<SyncReading>('sync-read', { scope });
    if (state !== null) await request('sync-stop', { scope, vaultId: state.vaultId });
    await keys.remove(scope);
  };

  /** This device holds no key: is there a synced copy it could join? */
  const lookForVault = async (replaced: boolean): Promise<void> => {
    idleCheckedAt = deps.now();
    report((await vaults.read()) === null ? { kind: 'off' } : { kind: 'locked', replaced });
  };

  const syncOnce = async (held: VaultKeys, allFiles = false): Promise<void> => {
    const at = { scope, vaultId: held.vaultId };
    const local = createLocalPort(request, scope, held.vaultId, deps.readBytes);
    const remote = vaults.open(held.vaultId);
    let failed: unknown = null;
    const changes = async (): Promise<void> => {
      await request('sync-start', at);
      try {
        await syncChanges(local, remote, held);
      } catch (err) {
        if (!isUploadProblem(err)) throw err;
        failed = err;
      }
    };
    try {
      await changes();
    } catch (err) {
      if (!(err instanceof RewoundError)) throw err;
      // Starting over sends this device's whole content and reads everything the relay has.
      await request('sync-stop', at);
      filesDue = true;
      await changes();
    }
    const now = deps.now();
    const every = missingFiles > 0 ? MISSING_FILES_MS : ALL_FILES_MS;
    if (allFiles || filesDue || now - filesCheckedAt >= every) {
      // Cleared first: a page edited while files are on their way needs another look.
      filesDue = false;
      try {
        missingFiles = await syncFiles(local, remote, held);
        filesCheckedAt = now;
      } catch (err) {
        filesDue = true;
        throw err;
      }
    }
    if (failed !== null) throw failed;
  };

  const cycle = async (): Promise<void> => {
    const vault = await keys.load(scope);
    if (vault === null) {
      opened = null;
      if (deps.now() - idleCheckedAt >= IDLE_CHECK_MS) await lookForVault(false);
      return;
    }
    if (opened?.vaultId !== vault.id) {
      opened = await openKeys(vault.id, vault.secret);
      filesDue = true;
      syncedAt = null;
      report({ kind: 'on', syncedAt, problem: null, missingFiles });
    }
    try {
      await syncOnce(opened);
    } catch (err) {
      if (!isStale(err)) throw err;
      await forget();
      await lookForVault(true);
      return;
    }
    syncedAt = deps.now();
    report({ kind: 'on', syncedAt, problem: null, missingFiles });
  };

  const refresh = async (): Promise<void> => {
    if (disposed) return;
    running ??= deps
      .alone(cycle)
      .catch((err: unknown) => {
        // Without a key there is nothing to pause: the next look will tell.
        if (opened !== null)
          report({ kind: 'on', syncedAt, problem: problemOf(err), missingFiles });
      })
      .finally(() => {
        running = null;
        schedule(POLL_MS);
      });
    return running;
  };

  /** Adopt a vault the user just made or opened, and sync at once. */
  const hold = async (vault: Parameters<KeyStore['save']>[1]): Promise<void> => {
    await keys.save(scope, vault);
    opened = null;
  };
  /** After a choice in the dialog: never leave its result to the next poll. */
  const settle = async (): Promise<void> => {
    idleCheckedAt = Number.NEGATIVE_INFINITY;
    if (running !== null) await running;
    await refresh();
  };

  /** Before the old copy goes, get everything from it that this device lacks. */
  const takeIn = async (vaultId: string): Promise<void> => {
    const held = await keys.load(scope);
    if (held?.id !== vaultId) throw new RelayApiError(409, 'VAULT_CHANGED', 'replaced meanwhile');
    const opened = await openKeys(held.id, held.secret);
    try {
      await syncOnce(opened, true);
    } catch (err) {
      if (isUploadProblem(err)) return;
      if (!(err instanceof DamagedError)) throw err;
      // Get everything else, so that replacing the copy anyway loses only what is damaged.
      const local = createLocalPort(request, scope, held.id, deps.readBytes);
      const remote = vaults.open(held.id);
      await takeReadable(local, remote, opened);
      await syncFiles(local, remote, opened).catch((reason: unknown) => {
        if (!(reason instanceof DamagedError) && !isUploadProblem(reason)) throw reason;
      });
      throw new LossError();
    }
  };

  const stop = content.subscribe((change) => {
    if (change === 'status' || change.scope !== scope) return;
    if (change.topic !== 'tasks') filesDue = true;
    if (opened !== null) schedule(AFTER_EDIT_MS);
  });

  return {
    refresh,
    setUp: async (passphrase, recoveryCode, intent) => {
      const { record, vault } = await createVault(passphrase, recoveryCode);
      try {
        await deps.alone(async () => {
          const current = intent === 'new' ? null : await vaults.read();
          if (current !== null && intent === 'replace') {
            await takeIn(current.id);
          }
          await vaults.put(record, current?.id ?? null);
          await hold(vault);
        });
      } catch (err) {
        // Another device was first. The dialog then shows what there is to unlock.
        if (!isStale(err)) throw err;
      }
      await settle();
    },
    unlock: async (typed) => {
      const record = await vaults.read();
      if (record === null) return settle();
      const vault = await unlockVault(record, typed);
      await deps.alone(() => hold(vault));
      return settle();
    },
    stopHere: async () => {
      await deps.alone(forget);
      await settle();
    },
    deleteCopy: async () => {
      await deps.alone(async () => {
        const current = await vaults.read();
        if (current !== null) await vaults.remove(current.id);
        await forget();
      });
      await settle();
    },
    dispose: () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      stop();
    },
  };
};
