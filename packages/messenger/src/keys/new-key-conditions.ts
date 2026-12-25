import type { BackupState, NewKeyConditions, NewKeyObstacle } from '../contract.js';

/** What a new recovery key depends on, all of it from this moment. */
export interface NewKeyFacts {
  /** Fresh answers came. Without them none of the other facts is known. */
  readonly hasAnswer: boolean;
  /** This device is signed by its owner. */
  readonly isSigned: boolean;
  /** All three private identity keys are here and belong to the identity on the server. */
  readonly holdsIdentity: boolean;
  /** `held`: this device has the key of the backup on the server. */
  readonly backup: 'none' | 'held' | 'not_held';
  /** Every entry of that backup is on this device, or cannot be opened by anyone. */
  readonly hasAllOfBackup: boolean;
  /** Of this device's own uploads. */
  readonly backupState: BackupState;
}

/**
 * N1 in 03-UI-SPEC.md. The first obstacle of each way, in the order of the table of reasons; without
 * an answer nothing else is known, so that one goes first. Whatever stops "lost" stops "seen" too.
 * Without a backup there is nothing that "seen" could lose, so it is as open as "lost".
 */
export function newKeyConditions(facts: NewKeyFacts): NewKeyConditions {
  const first = (): NewKeyObstacle | null => {
    if (!facts.hasAnswer) return 'offline';
    if (!facts.isSigned) return 'unconfirmed';
    if (!facts.holdsIdentity || facts.backup === 'not_held') return 'keys_missing';
    return null;
  };
  const second = (): NewKeyObstacle | null => {
    if (facts.backup === 'none') return null;
    if (!facts.hasAllOfBackup) return 'not_restored';
    return facts.backupState === 'complete' ? null : 'backup_unfinished';
  };
  const lost = first();
  return { lost, seen: lost ?? second(), hasBackup: facts.hasAnswer && facts.backup !== 'none' };
}
