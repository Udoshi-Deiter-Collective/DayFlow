import type { MatrixClient } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { NewKeyObstacle, PathResult, PathVariant } from '../contract.js';
import type { LocalState } from '../local/local-state.js';
import type { ResultRecord } from '../local/records.js';
import type { IdentityGate } from '../session/identity-gate.js';
import { type BackupDecision, type BackupSituation, decideBackup } from './backup-rule.js';
import { createIdentity } from './identity.js';
import { type Findings, findOut, marksOf } from './inspect.js';
import type { KeyRing } from './key-ring.js';
import type { KeyBytes } from './recovery-key.js';
import { variantOf } from './resume.js';
import { askForBackup, markOf } from './server-answers.js';
import { passesSuccessTest } from './success-test.js';

export interface KeyPathDeps {
  readonly matrix: MatrixClient;
  readonly crypto: CryptoApi;
  readonly ring: KeyRing;
  readonly gate: Pick<IdentityGate, 'duringFirst' | 'duringReset' | 'isRefused'>;
  readonly local: Pick<LocalState, 'record' | 'setRecord'>;
  readonly scope: string;
  readonly now: () => number;
  /** The client closes: a path that waits for an answer is given up. */
  readonly stopped: AbortSignal;
}

export type OnStep = (step: 1 | 2 | 3) => void;
export type NotDone = Exclude<PathResult, { readonly kind: 'done' }>;
/** The variant that really happened, or why the path is not done. The rescue follows. */
export type Ended = PathVariant | NotDone;

export const UNCERTAIN: NotDone = { kind: 'uncertain' };
export const REFUSED: NotDone = { kind: 'refused' };

/** What the server shows of the backup at this moment. */
export type BackupNow = Pick<BackupSituation, 'onServer' | 'holdsItsKey' | 'versionBefore'>;
/** Decides immediately before the call. `obstacle`: why nothing may be deleted. */
export type BackupRule = (
  now: BackupNow,
  found: Findings,
) => Promise<{ readonly decision: BackupDecision; readonly obstacle?: NewKeyObstacle }>;

export const ruleFor =
  (path: BackupSituation['path']): BackupRule =>
  async (now) => ({ decision: decideBackup({ ...now, path }) });

/**
 * Stores the keys of this device under `key`, with a backup by the rule. The private identity keys
 * must be here: the SDK would leave out missing ones without an error. Answers with what became of
 * the backup.
 */
/**
 * The SDK notes for each message key that it is in "the" backup, whichever that was, and forgets the
 * notes only when it sees its own backup go. After a page that closed in between, or a backup that
 * another device deleted, a new backup would stay empty and look complete. So no key counts as
 * backed up before a new one is made. The SDK has no public name for this; false if it is gone.
 */
async function forgetBackedUp(crypto: CryptoApi): Promise<boolean> {
  const { backupManager } = crypto as unknown as {
    readonly backupManager?: { disableKeyBackup?(): Promise<void> };
  };
  if (typeof backupManager?.disableKeyBackup !== 'function') return false;
  await backupManager.disableKeyBackup();
  return true;
}

export async function storeSafely(
  deps: KeyPathDeps,
  key: KeyBytes,
  rule: BackupRule,
  onStep: OnStep,
): Promise<Exclude<BackupDecision, 'stop'> | NotDone> {
  const { matrix, crypto, ring, local, scope } = deps;
  const found = await findOut(matrix, crypto);
  const { identity } = found.answers;
  if (!found.holdsKeys || identity === null || identity === 'incomplete') return UNCERTAIN;

  onStep(2);
  const versionBefore = (await local.record(scope))?.before.backupVersion ?? null;
  // The SDK reads the backup from memory, so make it look again first.
  await crypto.checkKeyBackupAndEnable();
  const now = await findOut(matrix, crypto);
  const { backup } = now.answers;
  const holdsItsKey =
    backup !== null && (await crypto.isKeyBackupTrusted(backup)).matchesDecryptionKey;
  const onServer =
    backup === null ? null : { version: backup.version ?? '', count: backup.count ?? 0 };
  // Nothing is awaited between this look and the call but the rule itself.
  const { decision, obstacle } = await rule({ onServer, holdsItsKey, versionBefore }, now);
  if (decision === 'stop') {
    return {
      kind: 'conditions_changed',
      reason: obstacle ?? 'backup_appeared',
      // The old recovery key works exactly as long as the setup it opens is whole.
      halfDone: now.state.kind !== 'complete',
    };
  }
  if (decision === 'replace' && !(await forgetBackedUp(crypto))) return UNCERTAIN;
  await ring.during(key, () =>
    crypto.bootstrapSecretStorage({
      setupNewSecretStorage: true,
      setupNewKeyBackup: decision === 'replace',
      createSecretStorageKey: async () => ({
        privateKey: key,
        keyInfo: { name: markOf(identity.master) },
      }),
    }),
  );
  onStep(3);
  return (await passesSuccessTest(matrix, crypto, key)) ? decision : UNCERTAIN;
}

/** A path that is done needs its record no more. One that threw may have changed something. */
export async function end(deps: KeyPathDeps, path: () => Promise<Ended>): Promise<Ended> {
  try {
    const result = await path();
    if (typeof result === 'string') await deps.local.setRecord(deps.scope, null);
    return result;
  } catch {
    return UNCERTAIN;
  }
}

/** The first setup. It changes nothing if the server has any keys. */
export const setUp = (deps: KeyPathDeps, key: KeyBytes, onStep: OnStep): Promise<Ended> =>
  end(deps, async () => {
    const { matrix, crypto, gate, local, scope, now, stopped } = deps;
    onStep(1);
    const { state, answers } = await findOut(matrix, crypto);
    if (state.kind !== 'no_keys') return REFUSED;
    await local.setRecord(scope, {
      path: 'setup',
      reason: null,
      startedAt: now(),
      before: marksOf(answers),
    });
    await createIdentity(matrix, crypto, gate, stopped);
    const stored = await storeSafely(deps, key, ruleFor({ kind: 'setup' }), onStep);
    return typeof stored === 'string' ? 'setup' : stored;
  });

export const signIfNeeded = async (
  { matrix, crypto }: Pick<KeyPathDeps, 'matrix' | 'crypto'>,
  found: Findings,
): Promise<void> => {
  const isSigned = found.state.kind === 'complete' && found.state.thisDevice === 'ready';
  if (!isSigned) await crypto.crossSignDevice(matrix.getDeviceId() ?? '');
};

/** The variant by the backup that the server has now. Rejects without an answer. */
export async function variantNow(
  matrix: MatrixClient,
  record: ResultRecord | null,
): Promise<PathVariant> {
  const backupVersion = (await askForBackup(matrix))?.version ?? null;
  return variantOf(record, { storageKeyId: null, identityKey: null, backupVersion });
}

/**
 * Goes on with a change that was interrupted, without a new identity (D-30, D-32). `rule` is that
 * of the path in the record, so that an old backup goes only where the person agreed to it.
 */
export const finish = (
  deps: KeyPathDeps,
  key: KeyBytes,
  rule: BackupRule,
  onStep: OnStep,
): Promise<Ended> =>
  end(deps, async () => {
    onStep(1);
    const found = await findOut(deps.matrix, deps.crypto);
    if (!found.holdsKeys) return REFUSED;
    await signIfNeeded(deps, found);
    const record = await deps.local.record(deps.scope);
    if (found.state.kind === 'complete') {
      // A recovery key works already. If it is not this one, "new key" is the way, not this.
      onStep(3);
      if (!(await passesSuccessTest(deps.matrix, deps.crypto, key))) return REFUSED;
      return variantOf(record, found.state.marks);
    }
    const stored = await storeSafely(deps, key, rule, onStep);
    return typeof stored === 'string' ? variantNow(deps.matrix, record) : stored;
  });
