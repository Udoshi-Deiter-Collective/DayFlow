import type { PublicMarks } from '../contract.js';
import { untilAnswered } from './identity.js';
import { findOut, marksOf } from './inspect.js';
import type { KeyBytes } from './recovery-key.js';
import {
  type Ended,
  end,
  type KeyPathDeps,
  type OnStep,
  REFUSED,
  ruleFor,
  signIfNeeded,
  storeSafely,
  UNCERTAIN,
} from './setup.js';

const areSame = (a: PublicMarks, b: PublicMarks): boolean =>
  a.storageKeyId === b.storageKeyId &&
  a.identityKey === b.identityKey &&
  a.backupVersion === b.backupVersion;

/**
 * Starts again: a new identity with the permission of the relay, and the confirmed key saved at once
 * (D-12, D-29). The SDK deletes the old key storage and every backup on the way, so from the moment
 * the server takes the new identity this goes on with whatever is still possible.
 *
 * `refused` only from a fresh answer that all three marks are those from before (T-03-41).
 */
export const startAgain = (
  deps: KeyPathDeps,
  key: KeyBytes,
  permissionId: string,
  onStep: OnStep,
): Promise<Ended> =>
  end(deps, async () => {
    const { matrix, crypto, gate, local, scope, now, stopped } = deps;
    onStep(1);
    const before = await findOut(matrix, crypto);
    // Without keys on the server there is nothing to start again: that is a first setup.
    if (before.state.kind === 'no_keys') return REFUSED;
    const marks = marksOf(before.answers);
    await local.setRecord(scope, {
      path: 'start_again',
      reason: null,
      startedAt: now(),
      before: marks,
    });

    let isAccepted = false;
    const accepted = (): void => {
      isAccepted = true;
      onStep(2);
    };
    const reset = gate.duringReset(permissionId, accepted, () =>
      crypto.resetEncryption(untilAnswered(stopped, gate.isRefused)),
    );
    const hasFailed = await reset.then(
      () => false,
      () => true,
    );
    if (hasFailed && !isAccepted) {
      // Rejects without an answer; then nothing is known.
      const after = await findOut(matrix, crypto);
      if (!areSame(marksOf(after.answers), marks)) return UNCERTAIN;
      await local.setRecord(scope, null);
      return REFUSED;
    }

    // The old backups and the old key storage may still be there if the SDK was stopped on its way.
    const found = await findOut(matrix, crypto);
    if (!found.holdsKeys) return UNCERTAIN;
    await signIfNeeded(deps, found);
    // Saving is one step here, the third: the second was the server's yes to the identity.
    const stored = await storeSafely(deps, key, ruleFor({ kind: 'start_again' }), (step) => {
      if (step === 2) onStep(3);
    });
    return typeof stored === 'string' ? 'start_again' : stored;
  });
