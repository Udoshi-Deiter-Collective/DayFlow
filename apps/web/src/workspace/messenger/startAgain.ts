import { authApi, runBrowserPasskeyCheck } from '../api/authApi';
import { relayClient } from '../api/relayClient';
import {
  type AppKeys,
  keySession,
  startAgainSession,
  stoppedTry,
  stoppedWait,
} from './clientHolder';
import { createIdentityCheck } from './identityCheck';
import {
  createStartAgainSession,
  type OtherDevice,
  type StartAgainEntry,
  type StartAgainExit,
} from './startAgainSession';

/** Starting again, tied to the relay and to the account's shared identity check. */

export const identityCheck = createIdentityCheck(relayClient, {
  sendStepUpEmail: authApi.sendStepUpEmail,
  verifyStepUp: authApi.verifyStepUp,
  passkeyProof: (checkId) => runBrowserPasskeyCheck(authApi, checkId),
});

const NO_DEVICES = async (): Promise<readonly OtherDevice[]> => [];

/** Begins the course and shows it. One that was running ends without a trace. */
export function beginStartAgain(
  keys: AppKeys,
  entry: StartAgainEntry,
  onExit: (exit: StartAgainExit) => void,
  devices: () => Promise<readonly OtherDevice[]> = NO_DEVICES,
): void {
  startAgainSession.getSnapshot()?.stop();
  // What an earlier try left to say is said or outdated by now.
  stoppedTry.set(null);
  stoppedWait.set(null);
  const session = createStartAgainSession(
    {
      check: identityCheck,
      keys,
      shown: keySession,
      devices,
      onExit,
      onOver: () => {
        if (startAgainSession.getSnapshot() === session) startAgainSession.set(null);
      },
    },
    entry,
  );
  startAgainSession.set(session);
}
