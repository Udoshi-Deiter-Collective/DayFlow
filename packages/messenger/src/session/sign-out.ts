import { openLocalState } from '../local/local-state.js';
import { ownerLock } from './owner-lock.js';
import { askToLetGo } from './tab-channel.js';

/** How long another tab may take to stop. */
const LET_GO_MS = 5_000;

/**
 * After a sign-in has certainly ended: deletes everything of this account, whichever tab owned it.
 * Close this tab's own client first. Rejects if something is left; then it can be repeated.
 */
export async function wipeLocalData(scope: string): Promise<void> {
  const wipe = (): Promise<void> => openLocalState().wipe(scope);
  const locks = globalThis.navigator?.locks;
  // Without locks no client can have run here.
  if (locks === undefined) return wipe();
  askToLetGo(scope);
  await locks.request(ownerLock(scope), { signal: AbortSignal.timeout(LET_GO_MS) }, wipe);
}
