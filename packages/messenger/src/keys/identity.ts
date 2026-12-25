import { type MatrixClient, MatrixError } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { UIAuthCallback } from 'matrix-js-sdk/lib/interactive-auth.js';
import { MessengerError } from '../errors.js';
import type { IdentityGate } from '../session/identity-gate.js';
import { askServer } from './server-answers.js';

const FIRST_PAUSE_MS = 2_000;
const LONGEST_PAUSE_MS = 60_000;

/** The server has decided. Anything else may have arrived although no answer came. */
const isClearAnswer = (error: unknown): boolean =>
  error instanceof MatrixError &&
  error.httpStatus !== undefined &&
  error.httpStatus >= 400 &&
  error.httpStatus < 500 &&
  error.httpStatus !== 408 &&
  error.httpStatus !== 429;

function pause(ms: number, stopped: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const giveUp = (): void => {
      clearTimeout(timer);
      reject(new MessengerError('no_answer'));
    };
    const timer = setTimeout(() => {
      stopped.removeEventListener('abort', giveUp);
      resolve();
    }, ms);
    if (stopped.aborted) giveUp();
    else stopped.addEventListener('abort', giveUp, { once: true });
  });
}

/**
 * Sends the identical body again until the answer is clear (D-36). The SDK stores the private keys
 * only after the answer, so to give up here would leave public keys on the server that belong to
 * nobody. Synapse accepts the same keys again.
 */
export const untilAnswered =
  (stopped: AbortSignal, isRefused: () => boolean = () => false): UIAuthCallback<void> =>
  async (upload) => {
    for (let wait = FIRST_PAUSE_MS; ; wait = Math.min(LONGEST_PAUSE_MS, wait * 2)) {
      try {
        return await upload(null);
      } catch (error) {
        // `isRefused`: the upload never left, and no repeat of it will (D-35).
        if (isClearAnswer(error) || isRefused()) throw error;
        await pause(wait, stopped);
      }
    }
  };

/** For every call that must not make a new identity, although the SDK would do so on its own. */
export const refuseNewIdentity: UIAuthCallback<void> = async () => {
  throw new MessengerError('no_new_identity');
};

/**
 * Makes the identity of someone who certainly has none. Internal: only behind a confirmed recovery
 * key (D-10).
 */
export async function createIdentity(
  matrix: MatrixClient,
  crypto: CryptoApi,
  gate: Pick<IdentityGate, 'duringFirst'>,
  stopped: AbortSignal,
): Promise<void> {
  const { identity } = await askServer(matrix);
  if (identity !== null) throw new MessengerError('no_new_identity');
  await gate.duringFirst(() =>
    crypto.bootstrapCrossSigning({
      setupNewCrossSigning: true,
      authUploadDeviceSigningKeys: untilAnswered(stopped),
    }),
  );
}
