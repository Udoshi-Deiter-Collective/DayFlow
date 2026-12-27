/**
 * Approving a browser from another one of the same account. Both show the same pictures; when the
 * person says they match, the new browser is signed and receives the key to the backup.
 */

import type { MatrixClient } from 'matrix-js-sdk';
import { CryptoEvent } from 'matrix-js-sdk/lib/crypto-api';
import {
  type ShowSasCallbacks,
  VerificationPhase,
  type VerificationRequest,
  VerificationRequestEvent,
  type Verifier,
  VerifierEvent,
} from 'matrix-js-sdk/lib/crypto-api/verification.js';
import type { Approval, ApprovalStep } from '../transport';

const SAS = 'm.sas.v1';
/** How long the key may take to arrive from the other browser. */
const KEY_MS = 30_000;

export function createApprovals(
  client: MatrixClient,
  tell: (approval: Approval | null) => void,
  pause: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
) {
  let current: VerificationRequest | null = null;
  let compare: ShowSasCallbacks | null = null;
  let running: Verifier | null = null;

  const crypto = () => {
    const found = client.getCrypto();
    if (!found) throw new Error('Encryption is off');
    return found;
  };
  const forget = (): void => {
    current?.removeAllListeners(VerificationRequestEvent.Change);
    current = null;
    compare = null;
    running = null;
  };
  const end = (approval: Approval | null): void => {
    forget();
    tell(approval);
  };

  /** The key comes by itself once the other side knows this browser. */
  const receive = async (): Promise<boolean> => {
    for (let waited = 0; waited < KEY_MS; waited += 500) {
      if ((await crypto().getSessionBackupPrivateKey()) !== null) {
        await crypto().checkKeyBackupAndEnable();
        await crypto().restoreKeyBackup();
        return true;
      }
      await pause(500);
    }
    return false;
  };

  const finish = async (isMine: boolean): Promise<void> => {
    const isDone = !isMine || (await receive().catch(() => false));
    end({ stage: isDone ? 'approved' : 'failed', isMine });
  };

  const run = (request: VerificationRequest, verifier: Verifier): void => {
    if (running) return;
    running = verifier;
    const isMine = request.initiatedByMe;
    verifier.on(VerifierEvent.ShowSas, (sas) => {
      compare = sas;
      const emojis = sas.sas.emoji ?? [];
      tell({ stage: 'compare', isMine, emojis });
    });
    void verifier.verify().then(
      () => finish(isMine),
      () => {
        if (current === request) end({ stage: 'failed', isMine });
      },
    );
  };

  const follow = (request: VerificationRequest): void => {
    forget();
    current = request;
    const changed = (): void => {
      if (current !== request) return;
      const isMine = request.initiatedByMe;
      if (request.verifier) run(request, request.verifier);
      else if (request.phase === VerificationPhase.Ready && isMine) {
        void request.startVerification(SAS).then(
          (verifier) => run(request, verifier),
          () => end({ stage: 'failed', isMine }),
        );
      } else if (request.phase === VerificationPhase.Cancelled) {
        // One that was never taken up here was taken up, or given up, elsewhere.
        end(isMine || request.accepting ? { stage: 'failed', isMine } : null);
      }
    };
    request.on(VerificationRequestEvent.Change, changed);
  };

  client.on(CryptoEvent.VerificationRequestReceived, (request) => {
    if (!request.isSelfVerification || current) return;
    // Only a browser that holds the key to the backup in use has something to give.
    void Promise.all([
      crypto().getSessionBackupPrivateKey(),
      crypto().getActiveSessionBackupVersion(),
    ]).then(([key, version]) => {
      if (key === null || version === null || current) return;
      follow(request);
      tell({ stage: 'asked', isMine: false });
    });
  });

  return async (step: ApprovalStep): Promise<void> => {
    if (step === 'ask') {
      follow(await crypto().requestOwnUserVerification());
      tell({ stage: 'waiting', isMine: true });
    } else if (step === 'accept') {
      await current?.accept();
    } else if (step === 'match') {
      await compare?.confirm();
    } else if (step === 'differ') {
      compare?.mismatch();
    } else {
      const request = current;
      end(null);
      if (request?.pending) await request.cancel();
    }
  };
}
