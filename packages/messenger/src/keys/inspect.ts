import type { MatrixClient } from 'matrix-js-sdk';
import { CrossSigningKey, type CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { PublicMarks, RealState } from '../contract.js';
import {
  askServer,
  isComplete,
  type ServerAnswers,
  type ServerIdentity,
} from './server-answers.js';

type ThisDevice = Extract<RealState, { kind: 'complete' }>['thisDevice'];

/** Makes the SDK ask the server about ourselves again, so that what follows is not from memory. */
async function refreshOwnKeys(crypto: CryptoApi, me: string): Promise<void> {
  await crypto.userHasCrossSigningKeys(me, true);
}

/** All three private keys are here and belong to the identity in this fresh answer. */
async function holdsKeys(crypto: CryptoApi, identity: ServerIdentity): Promise<boolean> {
  const [master, selfSigning, userSigning] = [
    await crypto.getCrossSigningKeyId(CrossSigningKey.Master),
    await crypto.getCrossSigningKeyId(CrossSigningKey.SelfSigning),
    await crypto.getCrossSigningKeyId(CrossSigningKey.UserSigning),
  ];
  return (
    master === identity.master &&
    selfSigning === identity.selfSigning &&
    userSigning === identity.userSigning
  );
}

const hasAnyIdentity = async (crypto: CryptoApi): Promise<boolean> => {
  const { privateKeysCachedLocally: here } = await crypto.getCrossSigningStatus();
  return here.masterKey && here.selfSigningKey && here.userSigningKey;
};

/** Signed by its owner, by a fresh answer. */
export async function isDeviceSigned(matrix: MatrixClient, crypto: CryptoApi): Promise<boolean> {
  const me = matrix.getSafeUserId();
  await refreshOwnKeys(crypto, me);
  const status = await crypto.getDeviceVerificationStatus(me, matrix.getDeviceId() ?? '');
  return status !== null && status.signedByOwner && status.crossSigningVerified;
}

export interface Findings {
  readonly state: Exclude<RealState, { kind: 'no_answer' }>;
  readonly answers: ServerAnswers;
  readonly holdsKeys: boolean;
}

export const marksOf = ({ identity, storage, backup }: ServerAnswers): PublicMarks => ({
  storageKeyId: storage?.keyId ?? null,
  identityKey: identity === null || identity === 'incomplete' ? null : identity.master,
  backupVersion: backup?.version ?? null,
});

/** Rejects without a whole answer. */
export async function findOut(matrix: MatrixClient, crypto: CryptoApi): Promise<Findings> {
  const hadIdentity = await hasAnyIdentity(crypto);
  const answers = await askServer(matrix);
  const { identity } = answers;
  if (identity === null) return { state: { kind: 'no_keys' }, answers, holdsKeys: false };

  const isSigned = await isDeviceSigned(matrix, crypto);
  const holds = identity !== 'incomplete' && (await holdsKeys(crypto, identity));
  const marks = marksOf(answers);
  if (!isComplete(answers)) {
    return {
      state: { kind: 'no_usable_setup', holdsKeys: holds, marks },
      answers,
      holdsKeys: holds,
    };
  }
  // The SDK forgets private keys once it sees another identity, so what was here before counts.
  const without: ThisDevice = hadIdentity ? 'other_identity' : 'lacks_keys';
  const thisDevice: ThisDevice = holds ? (isSigned ? 'ready' : 'unsigned') : without;
  return { state: { kind: 'complete', thisDevice, marks }, answers, holdsKeys: holds };
}

export const inspect = (matrix: MatrixClient, crypto: CryptoApi): Promise<RealState> =>
  findOut(matrix, crypto).then(
    ({ state }) => state,
    () => ({ kind: 'no_answer' }),
  );
