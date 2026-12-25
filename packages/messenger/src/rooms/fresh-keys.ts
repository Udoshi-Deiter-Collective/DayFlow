import type { MatrixClient } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { MessengerError } from '../errors.js';

const PAUSE_MS = 250;
const WAIT_MS = 10_000;

type Query = Awaited<ReturnType<MatrixClient['downloadKeysForUsers']>>;

export interface FreshKeys {
  /** Someone has joined: what the SDK knows about them may be from before (D-17). */
  joined(roomId: string, userId: string): void;
  /**
   * Before a message: the SDK knows every device that the server names now, and the next message
   * gets a key of its own if someone joined. Rejects if that cannot be shown.
   */
  prepare(roomId: string): Promise<void>;
}

export function createFreshKeys(
  matrix: Pick<MatrixClient, 'downloadKeysForUsers' | 'getRoom'>,
  crypto: CryptoApi,
): FreshKeys {
  const waiting = new Map<string, ReadonlySet<string>>();

  /** Known, and confirmed by its owner if the server's answer says so. */
  const isKnown = async (answer: Query, userId: string, deviceId: string): Promise<boolean> => {
    const status = await crypto.getDeviceVerificationStatus(userId, deviceId);
    if (status === null) return false;
    const owner = Object.keys(answer.self_signing_keys?.[userId]?.keys ?? {});
    const signatures = answer.device_keys[userId]?.[deviceId]?.signatures?.[userId] ?? {};
    return status.signedByOwner || !owner.some((key) => key in signatures);
  };
  const devicesOf = (answer: Query, userId: string): readonly string[] =>
    Object.keys(answer.device_keys[userId] ?? {});

  const areKnown = async (answer: Query, users: readonly string[]): Promise<boolean> => {
    const checks = users.flatMap((u) => devicesOf(answer, u).map((d) => isKnown(answer, u, d)));
    return (await Promise.all(checks)).every(Boolean);
  };
  const waitUntilKnown = async (answer: Query, users: readonly string[]): Promise<boolean> => {
    const end = performance.now() + WAIT_MS;
    while (!(await areKnown(answer, users))) {
      if (performance.now() > end) return false;
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
    return true;
  };

  return {
    joined: (roomId, userId) =>
      void waiting.set(roomId, new Set([...(waiting.get(roomId) ?? []), userId])),
    prepare: async (roomId) => {
      const asked = waiting.get(roomId);
      if (asked === undefined) return;
      const room = matrix.getRoom(roomId);
      const users = [...asked].filter((u) => room?.getMember(u)?.membership === 'join');
      if (users.length > 0) {
        const answer = await matrix.downloadKeysForUsers(users);
        if (!(await waitUntilKnown(answer, users))) {
          throw new MessengerError('member_keys_missing');
        }
      }
      await crypto.forceDiscardSession(roomId);
      // Someone may have joined in the meantime.
      if (waiting.get(roomId) === asked) waiting.delete(roomId);
    },
  };
}
