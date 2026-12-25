import type {
  BackupState,
  NewKeyConditions,
  NewKeyObstacle,
  NewKeyReason,
  Readable,
} from '../contract.js';
import type { LocalState } from '../local/local-state.js';
import { decideBackup } from './backup-rule.js';
import { type Findings, findOut, isDeviceSigned, marksOf } from './inspect.js';
import { type NewKeyFacts, newKeyConditions } from './new-key-conditions.js';
import type { KeyBytes } from './recovery-key.js';
import {
  type BackupRule,
  type Ended,
  end,
  type KeyPathDeps,
  type NotDone,
  type OnStep,
  storeSafely,
  UNCERTAIN,
  variantNow,
} from './setup.js';

export interface NewKeyDeps extends KeyPathDeps {
  readonly local: KeyPathDeps['local'] & Pick<LocalState, 'isRestoring' | 'unopenable'>;
  /** Of this device's own uploads. */
  readonly backupState: Readable<BackupState>;
}

const NO_ANSWER: NewKeyFacts = {
  ...{ hasAnswer: false, isSigned: false, holdsIdentity: false },
  ...{ backup: 'none', hasAllOfBackup: false, backupState: 'unknown' },
};

/**
 * "Everything restored": no restore is unfinished here, and this device holds as many message keys
 * as the backup has entries, less those that nobody can open. With its own uploads complete, what it
 * holds is in the backup, so the same number means the same keys.
 */
async function hasAllOf(
  { crypto, local, scope }: NewKeyDeps,
  backup: { readonly version?: string; readonly count?: number },
): Promise<boolean> {
  if (typeof backup.count !== 'number' || (await local.isRestoring(scope))) return false;
  const found = await local.unopenable(scope);
  const unopenable = found !== null && found.version === backup.version ? found.count : 0;
  return (await crypto.exportRoomKeys()).length + unopenable >= backup.count;
}

/** From the answers of this moment. `holdsItsKey`: this device has the key of the server's backup. */
async function factsFrom(
  deps: NewKeyDeps,
  { answers: { backup }, holdsKeys }: Findings,
  holdsItsKey: boolean,
): Promise<NewKeyFacts> {
  // An empty backup without a key is left from a creation whose answer was lost. Nothing is in it.
  const isThere = backup !== null && (holdsItsKey || (backup.count ?? 0) > 0);
  return {
    hasAnswer: true,
    isSigned: await isDeviceSigned(deps.matrix, deps.crypto),
    holdsIdentity: holdsKeys,
    backup: !isThere ? 'none' : holdsItsKey ? 'held' : 'not_held',
    hasAllOfBackup: isThere && (await hasAllOf(deps, backup)),
    backupState: deps.backupState.getSnapshot(),
  };
}

interface Look {
  readonly found: Findings;
  readonly conditions: NewKeyConditions;
}

/** Null without an answer. Signs this device first if only the signature is missing. */
async function look(deps: NewKeyDeps): Promise<Look | null> {
  const { matrix, crypto } = deps;
  try {
    const found = await findOut(matrix, crypto);
    if (found.holdsKeys && !(await isDeviceSigned(matrix, crypto))) {
      await crypto.crossSignDevice(matrix.getDeviceId() ?? '');
    }
    // The SDK reads the backup from memory, so make it look again first.
    await crypto.checkKeyBackupAndEnable();
    const { backup } = found.answers;
    const holdsItsKey =
      backup !== null && (await crypto.isKeyBackupTrusted(backup)).matchesDecryptionKey;
    return { found, conditions: newKeyConditions(await factsFrom(deps, found, holdsItsKey)) };
  } catch {
    return null;
  }
}

export const conditionsNow = async (deps: NewKeyDeps): Promise<NewKeyConditions> =>
  (await look(deps))?.conditions ?? newKeyConditions(NO_ANSWER);

const obstacleTo = (reason: NewKeyReason, conditions: NewKeyConditions): NewKeyObstacle | null => {
  if (reason === 'seen') return conditions.seen;
  // A backup that this device has no key for was made elsewhere since.
  if (reason === 'no_backup' && conditions.lost === 'keys_missing' && conditions.hasBackup) {
    return 'backup_appeared';
  }
  return conditions.lost;
};

/**
 * The conditions of N1, looked at again immediately before a backup is deleted or made (T-03-42).
 * `isFirstTry`: nothing was changed yet, so a backup that this path did not expect is another's.
 */
export const newKeyRule =
  (deps: NewKeyDeps, reason: NewKeyReason, isFirstTry: boolean): BackupRule =>
  async (now, found) => {
    const conditions = newKeyConditions(await factsFrom(deps, found, now.holdsItsKey));
    const obstacle = obstacleTo(reason, conditions);
    if (obstacle !== null) return { decision: 'stop', obstacle };
    const appeared = { decision: 'stop', obstacle: 'backup_appeared' } as const;
    if (isFirstTry && reason === 'no_backup' && conditions.hasBackup) return appeared;
    const decision = decideBackup({
      ...now,
      path: { kind: 'new_key', reason, mayReplace: conditions.seen === null },
    });
    // "Seen" ends with another backup than the one that was seen, or changes nothing.
    if (isFirstTry && reason === 'seen' && decision === 'keep') return appeared;
    return { decision };
  };

const changed = (reason: NewKeyObstacle): NotDone => ({
  kind: 'conditions_changed',
  reason,
  halfDone: false,
});

/** A new recovery key on a device that works (D-11, D-28). Deletes nothing unless "seen" may. */
export const newKey = (
  deps: NewKeyDeps,
  key: KeyBytes,
  reason: NewKeyReason,
  onStep: OnStep,
): Promise<Ended> =>
  end(deps, async () => {
    const { matrix, local, scope, now } = deps;
    onStep(1);
    const first = await look(deps);
    if (first === null) return changed('offline');
    const obstacle = obstacleTo(reason, first.conditions);
    if (obstacle !== null) return changed(obstacle);
    if (reason === 'no_backup' && first.conditions.hasBackup) return changed('backup_appeared');

    const record = {
      ...({ path: 'new_key', reason, startedAt: now() } as const),
      before: marksOf(first.found.answers),
    };
    await local.setRecord(scope, record);
    const stored = await storeSafely(deps, key, newKeyRule(deps, reason, true), onStep);
    if (typeof stored !== 'string') {
      // Stopped by the last look: nothing was changed, so nothing is left to find out.
      if (stored.kind === 'conditions_changed' && !stored.halfDone)
        await local.setRecord(scope, null);
      return stored;
    }
    const variant = await variantNow(matrix, record);
    // "Lost" promises that the backup is the one from before.
    return stored === 'keep' && variant !== 'lost' ? UNCERTAIN : variant;
  });
