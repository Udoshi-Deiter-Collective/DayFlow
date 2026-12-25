import {
  anyStoreLeft,
  isCertainEnd,
  KEPT_AFTER_END_MS,
  openLocalState,
} from '@dayflow/messenger/local';
import type { FailedRefresh } from '../state/authStore';
import { closeClient } from './clientHolder';

/**
 * What happens to messages in this browser when a sign-in begins or ends (D-33). A mistake here
 * deletes messages for good, so only a certain end or another account's sign-in deletes.
 */

export interface SignIn {
  /** Null: nobody is signed in. */
  readonly accountId: string | null;
  readonly failedRefresh: FailedRefresh | null;
}

export interface LocalFacts {
  readonly hasNote: boolean;
  readonly localCopy: 'kept' | 'deleted' | 'none' | 'unknown';
  readonly keptUntil: number | null;
}

async function settle({ accountId, failedRefresh }: SignIn): Promise<LocalFacts> {
  const local = openLocalState();
  await closeClient(accountId);

  if (accountId !== null) {
    await local.settleAfterSignIn(accountId);
    const isOn = await local.holdsStore(accountId);
    if (isOn) await local.setNote(true);
    return { hasNote: isOn, localCopy: 'none', keptUntil: null };
  }

  const hadMessages = (await local.hasNote()) || (await anyStoreLeft());
  if (!hadMessages) return { hasNote: false, localCopy: 'none', keptUntil: null };

  if (failedRefresh?.kind === 'ended' && failedRefresh.accountId !== null) {
    const { accountId: scope, code, firstCode } = failedRefresh;
    if (isCertainEnd(code) || isCertainEnd(firstCode)) {
      try {
        await local.wipe(scope);
        await local.setNote(true);
      } catch {
        // Due at once: `expire` tries again now, and at every later start.
        await local.markEnded(scope, Date.now() - KEPT_AFTER_END_MS);
      }
    } else {
      await local.markEnded(scope, Date.now());
    }
  }

  await local.expire(Date.now());
  const hasNote = await local.hasNote();
  if (!(await anyStoreLeft())) return { hasNote, localCopy: 'deleted', keptUntil: null };
  const endedAt = await local.endedAt();
  return endedAt === null
    ? { hasNote, localCopy: 'unknown', keptUntil: null }
    : { hasNote, localCopy: 'kept', keptUntil: endedAt + KEPT_AFTER_END_MS };
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * One after another, because the app and the dialog both ask. Safe to repeat. Rejects if something
 * that has to go is still there; then nothing of the messenger may open.
 */
export function settleLocalData(signIn: SignIn): Promise<LocalFacts> {
  const settled = queue.then(() => settle(signIn));
  queue = settled.catch(() => undefined);
  return settled;
}
