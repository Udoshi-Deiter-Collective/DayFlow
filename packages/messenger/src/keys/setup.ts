import type { MatrixClient } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { PathResult } from '../contract.js';
import type { LocalState } from '../local/local-state.js';
import { type BackupPath, decideBackup } from './backup-rule.js';
import { createIdentity } from './identity.js';
import { type Findings, findOut, marksOf } from './inspect.js';
import type { KeyRing } from './key-ring.js';
import type { KeyBytes } from './recovery-key.js';
import { markOf } from './server-answers.js';
import { passesSuccessTest } from './success-test.js';

export interface KeyPathDeps {
  readonly matrix: MatrixClient;
  readonly crypto: CryptoApi;
  readonly ring: KeyRing;
  readonly local: Pick<LocalState, 'record' | 'setRecord'>;
  readonly scope: string;
  readonly now: () => number;
  /** The client closes: a path that waits for an answer is given up. */
  readonly stopped: AbortSignal;
}

type OnStep = (step: 1 | 2 | 3) => void;
/** `done` lacks the result of the rescue, which follows. */
export type SetupResult = 'done' | Exclude<PathResult, { readonly kind: 'done' }>;

const UNCERTAIN: SetupResult = { kind: 'uncertain' };
const REFUSED: SetupResult = { kind: 'refused' };

/**
 * Stores the keys of this device under `key`, with a backup by the rule. The private identity keys
 * must be here: the SDK would leave out missing ones without an error.
 */
async function storeSafely(
  deps: KeyPathDeps,
  key: KeyBytes,
  path: BackupPath,
  onStep: OnStep,
): Promise<SetupResult> {
  const { matrix, crypto, ring, local, scope } = deps;
  const found = await findOut(matrix, crypto);
  const { identity } = found.answers;
  if (!found.holdsKeys || identity === null || identity === 'incomplete') return UNCERTAIN;

  onStep(2);
  const versionBefore = (await local.record(scope))?.before.backupVersion ?? null;
  // The SDK reads the backup from memory, so make it look again first.
  await crypto.checkKeyBackupAndEnable();
  const { backup } = (await findOut(matrix, crypto)).answers;
  const holdsItsKey =
    backup !== null && (await crypto.isKeyBackupTrusted(backup)).matchesDecryptionKey;
  const decision = decideBackup({ path, onServer: backup, holdsItsKey, versionBefore });
  if (decision === 'stop') {
    return { kind: 'conditions_changed', reason: 'backup_appeared', halfDone: true };
  }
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
  return (await passesSuccessTest(matrix, crypto, key)) ? 'done' : UNCERTAIN;
}

async function end(deps: KeyPathDeps, path: () => Promise<SetupResult>): Promise<SetupResult> {
  try {
    const result = await path();
    if (result === 'done') await deps.local.setRecord(deps.scope, null);
    return result;
  } catch {
    return UNCERTAIN;
  }
}

/** The first setup. It changes nothing if the server has any keys. */
export const setUp = (deps: KeyPathDeps, key: KeyBytes, onStep: OnStep): Promise<SetupResult> =>
  end(deps, async () => {
    const { matrix, crypto, local, scope, now, stopped } = deps;
    onStep(1);
    const { state, answers } = await findOut(matrix, crypto);
    if (state.kind !== 'no_keys') return REFUSED;
    await local.setRecord(scope, {
      path: 'setup',
      reason: null,
      startedAt: now(),
      before: marksOf(answers),
    });
    await createIdentity(matrix, crypto, stopped);
    return storeSafely(deps, key, { kind: 'setup' }, onStep);
  });

const signIfNeeded = async ({ matrix, crypto }: KeyPathDeps, found: Findings): Promise<void> => {
  const isSigned = found.state.kind === 'complete' && found.state.thisDevice === 'ready';
  if (!isSigned) await crypto.crossSignDevice(matrix.getDeviceId() ?? '');
};

/** Goes on with a setup that was interrupted, without a new identity (D-30, D-32). */
export const finish = (deps: KeyPathDeps, key: KeyBytes, onStep: OnStep): Promise<SetupResult> =>
  end(deps, async () => {
    onStep(1);
    const found = await findOut(deps.matrix, deps.crypto);
    if (!found.holdsKeys) return REFUSED;
    await signIfNeeded(deps, found);
    if (found.state.kind === 'complete') {
      // A recovery key works already. If it is not this one, "new key" is the way, not this.
      onStep(3);
      return (await passesSuccessTest(deps.matrix, deps.crypto, key)) ? 'done' : REFUSED;
    }
    return storeSafely(deps, key, { kind: 'setup' }, onStep);
  });
