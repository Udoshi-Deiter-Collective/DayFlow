import {
  anyStoreLeft,
  isCertainEnd,
  KEPT_AFTER_END_MS,
  openLocalState,
  wipeLocalData,
} from '@dayflow/messenger/local';
import type { FailedRefresh } from '../state/authStore';
import { closeClient, pauseSending } from './clientHolder';
import { deleteAfterEnd } from './signOutOrder';

/**
 * What happens to messages in this browser when a sign-in begins or ends (D-33). A mistake here
 * deletes messages for good, so only a certain end or another account's sign-in deletes.
 */

export interface SignIn {
  /** Null: nobody is signed in. */
  readonly accountId: string | null;
  readonly failedRefresh: FailedRefresh | null;
  /** The relay has just renewed the sign-in or begun a new one. */
  readonly isFresh?: boolean;
}

export interface LocalFacts {
  readonly hasNote: boolean;
  readonly localCopy: 'kept' | 'deleted' | 'none' | 'unknown';
  readonly keptUntil: number | null;
}

/** Over all tabs: nobody looks at a mark while a sign-out is running. */
export async function alone<T>(task: () => Promise<T>): Promise<T> {
  // Without locks there is no messenger here either (D-07).
  if (navigator.locks === undefined) return task();
  return (await navigator.locks.request('dayflow-messenger-sign-out', task)) as T;
}

const CLOSE_MS = 5_000;

/** What a sign-out in this browser needs from the package and from this tab's client. */
export const signOutSteps = (scope: string) => {
  const local = openLocalState();
  return {
    mark: (isCertain: boolean) => local.setSignOutMark({ scope, isCertain }),
    unmark: () => local.setSignOutMark(null),
    pauseSending,
    wipe: async () => {
      // One that is still being opened may wait for the network. Then the wait for the other tabs ends
      // without a deletion, which can be repeated.
      await Promise.race([
        closeClient(null),
        new Promise((resolve) => setTimeout(resolve, CLOSE_MS)),
      ]);
      await wipeLocalData(scope);
    },
  };
};

/** Ends a chosen sign-out that a closed page or a lost answer has interrupted. */
async function finishSignOut({ accountId, failedRefresh, isFresh = false }: SignIn): Promise<void> {
  const mark = await openLocalState().signOutMark();
  if (mark === null) return;
  const steps = signOutSteps(mark.scope);
  const hasEnded = accountId === null ? failedRefresh?.kind === 'ended' : accountId !== mark.scope;
  if (mark.isCertain || hasEnded) {
    if ((await deleteAfterEnd(steps)) === 'copy_left') throw new Error('Local data is left');
  } else if (accountId === mark.scope && isFresh) {
    await steps.unmark();
    pauseSending(false);
  }
}

async function settle({ accountId, failedRefresh }: SignIn): Promise<LocalFacts> {
  const local = openLocalState();
  await closeClient(accountId);

  if (accountId !== null) {
    await local.settleAfterSignIn(accountId);
    // An old store with messages counts too, so that a sign-out asks and deletes it.
    const isOn = (await local.holdsStore(accountId)) || (await local.kept(accountId)).length > 0;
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
  const settled = queue.then(() =>
    alone(async () => {
      await finishSignOut(signIn);
      return settle(signIn);
    }),
  );
  queue = settled.catch(() => undefined);
  return settled;
}
