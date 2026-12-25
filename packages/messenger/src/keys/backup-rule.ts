import type { NewKeyReason } from '../contract.js';

export type BackupPath =
  | { readonly kind: 'setup' }
  /** `mayReplace`: all conditions of "someone may have seen my key" hold at this moment. */
  | { readonly kind: 'new_key'; readonly reason: NewKeyReason; readonly mayReplace: boolean }
  | { readonly kind: 'start_again' };

export interface BackupSituation {
  readonly path: BackupPath;
  /** Looked up immediately before. */
  readonly onServer: { readonly version: string; readonly count: number } | null;
  /** This device has the key of the backup on the server. */
  readonly holdsItsKey: boolean;
  /** The version when the path began, or null if there was none. */
  readonly versionBefore: string | null;
}

/** `replace`: the SDK deletes every backup and makes one. `stop`: nothing may be deleted. */
export type BackupDecision = 'replace' | 'keep' | 'stop';

/** "Backup when finishing" in 03-UI-SPEC.md, section 5. The first match wins. */
export function decideBackup({
  path,
  onServer,
  holdsItsKey,
  versionBefore,
}: BackupSituation): BackupDecision {
  const isOldOne = onServer !== null && onServer.version === versionBefore;
  if (isOldOne && path.kind === 'new_key' && path.reason === 'seen') {
    return path.mayReplace ? 'replace' : 'stop';
  }
  if (isOldOne && path.kind === 'start_again') return 'replace';
  if (onServer === null) return 'replace';
  if (holdsItsKey) return 'keep';
  // Its creation was not answered, so its key was never stored anywhere.
  if (onServer.count === 0) return 'replace';
  return 'stop';
}
