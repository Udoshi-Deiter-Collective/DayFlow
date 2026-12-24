import { randomBytes } from 'node:crypto';
import type { MatrixDevice } from './store.js';

const randomHex = (): string => randomBytes(16).toString('hex');

/**
 * Random, so a Matrix ID says nothing about the account behind it. The leading `u` keeps the
 * localpart from ever being all digits.
 */
export function newMatrixIdentifiers(): MatrixDevice {
  return { localpart: `u${randomHex()}`, matrixDeviceId: randomHex() };
}

export const matrixUserId = (localpart: string, serverName: string): string =>
  `@${localpart}:${serverName}`;

/** Null for a name of another server, or one that this relay cannot have given out. */
export function localpartOf(userId: string, serverName: string): string | null {
  const localpart = userId.match(/^@(u[0-9a-f]{32}):/)?.[1];
  // Compared whole, so that nothing can hide behind the server name.
  return localpart !== undefined && matrixUserId(localpart, serverName) === userId
    ? localpart
    : null;
}
